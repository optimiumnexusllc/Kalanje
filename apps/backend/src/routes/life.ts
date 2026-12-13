import { Router, type Request } from 'express';
import { z } from 'zod';
import fs from 'node:fs';
import path from 'node:path';
import { and, asc, count, desc, eq, gte, inArray, isNull, lte, ne, or, sql, type SQL } from 'drizzle-orm';
import { db, schema } from '../db/index.js';
import { parse, zDate, zId } from '../lib/validate.js';
import { badRequest, forbidden, notFound } from '../lib/errors.js';
import { ADMINS, STAFF, me, requireRole } from '../middleware/auth.js';
import { assertClassAccess, assertClassSubjectWrite, assertSameSchool, assertStudentAccess, guardiansOf, parentChildIds, schoolScope } from '../lib/access.js';
import { notify } from '../lib/notify.js';
import { audit } from '../lib/audit.js';
import { contentMatchesType } from '../lib/filetype.js';
import { storagePath } from '../lib/workers.js';
import { config } from '../config.js';
import type { AuthUser } from '../lib/tokens.js';

const { attendance, students, classes, announcements, announcementReads, conversations, messages, users, notifications,
  files, homework, resources, classSubjects, guardianships } = schema;
export const lifeRouter = Router();

// ─── Absences & retards ─────────────────────────────────────────
lifeRouter.get('/attendance', requireRole(...STAFF), async (req, res) => {
  const q = parse(z.object({ classId: zId.optional(), studentId: zId.optional(), date: zDate.optional(), from: zDate.optional(), to: zDate.optional(),
    justification: z.enum(['NONE', 'PENDING', 'ACCEPTED', 'REJECTED']).optional() }), req.query);
  const conds: SQL[] = [eq(attendance.schoolId, schoolScope(req))];
  if (q.classId) { await assertClassAccess(me(req), q.classId); conds.push(eq(attendance.classId, q.classId)); }
  else if (me(req).role === 'TEACHER' && !q.studentId) throw badRequest('Précisez la classe');
  if (q.studentId) { await assertStudentAccess(me(req), q.studentId); conds.push(eq(attendance.studentId, q.studentId)); }
  if (q.date) conds.push(eq(attendance.date, q.date));
  if (q.from) conds.push(gte(attendance.date, q.from));
  if (q.to) conds.push(lte(attendance.date, q.to));
  if (q.justification) conds.push(eq(attendance.justificationStatus, q.justification));
  const rows = await db.select({ a: attendance, s: students, c: classes.name }).from(attendance)
    .innerJoin(students, eq(students.id, attendance.studentId)).innerJoin(classes, eq(classes.id, attendance.classId))
    .where(and(...conds)).orderBy(desc(attendance.date), asc(students.lastName)).limit(1000);
  res.json(rows.map((r) => ({ ...r.a, studentName: `${r.s.lastName} ${r.s.firstName}`, matricule: r.s.matricule, className: r.c })));
});

/** Appel : enregistre les absents/retardataires d'une séance et prévient immédiatement les parents (push + SMS). */
lifeRouter.post('/attendance/roll-call', requireRole(...STAFF), async (req, res) => {
  const body = parse(z.object({
    classId: zId, date: zDate, session: z.string().max(50).optional(),
    entries: z.array(z.object({ studentId: zId, type: z.enum(['ABSENCE', 'RETARD']), minutesLate: z.number().int().min(1).max(300).optional() })),
  }), req.body);
  const cls = await assertClassAccess(me(req), body.classId);
  const roster = await db.select().from(students).where(eq(students.classId, cls.id));
  for (const e of body.entries) if (!roster.some((s) => s.id === e.studentId)) throw badRequest('Élève hors de la classe');
  // Remplace l'appel existant pour cette séance (permet la correction)
  const sessionCond = body.session ? eq(attendance.session, body.session) : isNull(attendance.session);
  const previous = await db.select().from(attendance).where(and(eq(attendance.classId, cls.id), eq(attendance.date, body.date), sessionCond));
  const created = await db.transaction(async (tx) => {
    const keep = previous.filter((p) => body.entries.some((e) => e.studentId === p.studentId && e.type === p.type));
    const toDelete = previous.filter((p) => !keep.includes(p));
    if (toDelete.length) await tx.delete(attendance).where(inArray(attendance.id, toDelete.map((p) => p.id)));
    const fresh = body.entries.filter((e) => !keep.some((k) => k.studentId === e.studentId && k.type === e.type));
    return fresh.length ? tx.insert(attendance).values(fresh.map((e) => ({
      schoolId: cls.schoolId, classId: cls.id, studentId: e.studentId, date: body.date, session: body.session ?? null,
      type: e.type, minutesLate: e.type === 'RETARD' ? e.minutesLate ?? null : null, recordedBy: me(req).id,
    }))).returning() : [];
  });
  const links = await guardiansOf(created.map((c) => c.studentId));
  const d = new Date(body.date).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
  await notify(links.map((l) => {
    const a = created.find((c) => c.studentId === l.studentId)!;
    const s = roster.find((x) => x.id === l.studentId)!;
    return { userId: l.parentId, studentId: s.id, type: 'ATTENDANCE' as const, sms: a.type === 'ABSENCE',
      title: a.type === 'ABSENCE' ? `Absence — ${s.firstName}` : `Retard — ${s.firstName}`,
      body: a.type === 'ABSENCE' ? `${s.firstName} a été noté(e) absent(e) le ${d}${body.session ? ` (${body.session})` : ''}. Vous pouvez justifier l’absence dans l’application.`
        : `${s.firstName} est arrivé(e) en retard${a.minutesLate ? ` de ${a.minutesLate} min` : ''} le ${d}.`,
      data: { attendanceId: a.id } };
  }));
  res.status(201).json({ recorded: body.entries.length, notified: links.length });
});

/** Le parent justifie une absence. */
lifeRouter.post('/attendance/:id/justify', requireRole('PARENT'), async (req, res) => {
  const [a] = await db.select().from(attendance).where(eq(attendance.id, parse(zId, req.params.id)));
  if (!a) throw notFound();
  await assertStudentAccess(me(req), a.studentId);
  if (a.justificationStatus === 'ACCEPTED') throw badRequest('Absence déjà justifiée');
  const { reason } = parse(z.object({ reason: z.string().min(3).max(1000) }), req.body);
  const [na] = await db.update(attendance).set({ justificationStatus: 'PENDING', justificationReason: reason }).where(eq(attendance.id, a.id)).returning();
  res.json(na);
});

/** L'administration valide ou refuse le justificatif. */
lifeRouter.patch('/attendance/:id/justification', requireRole(...ADMINS), async (req, res) => {
  const [a] = await db.select().from(attendance).where(eq(attendance.id, parse(zId, req.params.id)));
  if (!a) throw notFound();
  assertSameSchool(me(req), a.schoolId);
  const { status, reason } = parse(z.object({ status: z.enum(['ACCEPTED', 'REJECTED']), reason: z.string().optional() }), req.body);
  const [na] = await db.update(attendance).set({ justificationStatus: status, justifiedBy: me(req).id, ...(reason ? { justificationReason: reason } : {}) })
    .where(eq(attendance.id, a.id)).returning();
  const links = await guardiansOf([a.studentId]);
  await notify(links.map((l) => ({ userId: l.parentId, studentId: a.studentId, type: 'ATTENDANCE' as const,
    title: status === 'ACCEPTED' ? 'Justificatif accepté' : 'Justificatif refusé',
    body: `Absence du ${new Date(a.date).toLocaleDateString('fr-FR')} : justificatif ${status === 'ACCEPTED' ? 'accepté' : 'refusé'}.` })));
  await audit(req, { action: 'JUSTIFICATION', entity: 'attendance', entityId: a.id, before: { status: a.justificationStatus }, after: { status } });
  res.json(na);
});

lifeRouter.delete('/attendance/:id', requireRole(...STAFF), async (req, res) => {
  const [a] = await db.select().from(attendance).where(eq(attendance.id, parse(zId, req.params.id)));
  if (!a) throw notFound();
  await assertClassAccess(me(req), a.classId);
  await db.delete(attendance).where(eq(attendance.id, a.id));
  await audit(req, { action: 'DELETE', entity: 'attendance', entityId: a.id, before: a });
  res.status(204).end();
});

// ─── Annonces ───────────────────────────────────────────────────
/** Annonces visibles par un parent : celles des écoles, niveaux et classes de ses enfants. */
export async function announcementsForParent(parentId: string, studentId?: string) {
  const kids = studentId ? [studentId] : await parentChildIds(parentId);
  if (!kids.length) return [];
  const ks = await db.select({ s: students, c: classes }).from(students).leftJoin(classes, eq(classes.id, students.classId)).where(inArray(students.id, kids));
  const conds = ks.map(({ s, c }) => or(
    and(eq(announcements.schoolId, s.schoolId), eq(announcements.targetType, 'ALL')),
    ...(c ? [and(eq(announcements.schoolId, s.schoolId), eq(announcements.targetType, 'LEVEL'), eq(announcements.targetValue, c.level)),
      and(eq(announcements.schoolId, s.schoolId), eq(announcements.targetType, 'CLASS'), eq(announcements.targetValue, c.id))] : []),
  )!);
  const rows = await db.select({ a: announcements, read: announcementReads.readAt, af: users.firstName, al: users.lastName }).from(announcements)
    .leftJoin(announcementReads, and(eq(announcementReads.announcementId, announcements.id), eq(announcementReads.userId, parentId)))
    .leftJoin(users, eq(users.id, announcements.authorId))
    .where(and(or(...conds), lte(announcements.publishedAt, new Date()))).orderBy(desc(announcements.pinned), desc(announcements.publishedAt)).limit(100);
  return rows.map((r) => ({ ...r.a, isRead: !!r.read, authorName: r.al ? `${r.af} ${r.al}` : null }));
}

lifeRouter.get('/announcements', async (req, res) => {
  const u = me(req);
  if (u.role === 'PARENT') {
    const studentId = req.query.studentId ? parse(zId, req.query.studentId) : undefined;
    if (studentId) await assertStudentAccess(u, studentId);
    return res.json(await announcementsForParent(u.id, studentId));
  }
  const sid = schoolScope(req);
  const rows = await db.select({
    a: announcements, af: users.firstName, al: users.lastName,
    reads: sql<number>`(select count(*)::int from announcement_reads r where r.announcement_id = "announcements"."id")`,
  }).from(announcements).leftJoin(users, eq(users.id, announcements.authorId))
    .where(eq(announcements.schoolId, sid)).orderBy(desc(announcements.pinned), desc(announcements.publishedAt)).limit(200);
  res.json(rows.map((r) => ({ ...r.a, authorName: r.al ? `${r.af} ${r.al}` : null, readCount: r.reads })));
});

const zAnnouncement = z.object({
  title: z.string().min(3).max(150), body: z.string().min(3).max(10000), targetType: z.enum(['ALL', 'LEVEL', 'CLASS']).default('ALL'),
  targetValue: z.string().optional().nullable(), pinned: z.boolean().default(false), sms: z.boolean().default(false),
});

/** Contrôle de la cible d'une annonce : un enseignant ne vise que ses classes ; une classe doit être de l'établissement. */
async function assertTarget(req: Request, sid: string, targetType: 'ALL' | 'LEVEL' | 'CLASS', targetValue: string | null | undefined) {
  if (targetType !== 'ALL' && !targetValue) throw badRequest('Précisez le niveau ou la classe ciblée');
  if (targetType === 'CLASS') {
    const cls = await assertClassAccess(me(req), parse(zId, targetValue));
    if (cls.schoolId !== sid) throw forbidden('Classe d’un autre établissement');
  } else if (me(req).role === 'TEACHER') throw forbidden('Un enseignant ne peut publier que pour ses classes');
}

lifeRouter.post('/announcements', requireRole(...STAFF), async (req, res) => {
  const sid = schoolScope(req);
  const { sms, ...body } = parse(zAnnouncement, req.body);
  await assertTarget(req, sid, body.targetType, body.targetValue);
  const [a] = await db.insert(announcements).values({ ...body, schoolId: sid, authorId: me(req).id }).returning();
  // Destinataires
  const stConds: SQL[] = [eq(students.schoolId, sid), eq(students.status, 'ACTIVE')];
  if (body.targetType === 'CLASS') stConds.push(eq(students.classId, body.targetValue!));
  const roster = body.targetType === 'LEVEL'
    ? (await db.select({ s: students }).from(students).innerJoin(classes, eq(classes.id, students.classId)).where(and(...stConds, eq(classes.level, body.targetValue!)))).map((r) => r.s)
    : await db.select().from(students).where(and(...stConds));
  const links = await guardiansOf(roster.map((s) => s.id));
  const perParent = new Map<string, string>();
  links.forEach((l) => perParent.has(l.parentId) || perParent.set(l.parentId, l.studentId));
  await notify([...perParent.entries()].map(([parentId, studentId]) => ({
    userId: parentId, studentId, type: 'ANNOUNCEMENT' as const, sms, title: `Annonce : ${a.title}`, body: a.body.slice(0, 140), data: { announcementId: a.id },
  })));
  await audit(req, { action: 'CREATE', entity: 'announcement', entityId: a.id, after: { title: a.title, targetType: a.targetType, recipients: perParent.size } });
  res.status(201).json({ ...a, recipients: perParent.size });
});

lifeRouter.patch('/announcements/:id', requireRole(...STAFF), async (req, res) => {
  const [a] = await db.select().from(announcements).where(eq(announcements.id, parse(zId, req.params.id)));
  if (!a) throw notFound();
  assertSameSchool(me(req), a.schoolId);
  if (me(req).role === 'TEACHER' && a.authorId !== me(req).id) throw forbidden();
  const { sms: _s, ...body } = parse(zAnnouncement.partial(), req.body);
  if (body.targetType !== undefined || body.targetValue !== undefined)
    await assertTarget(req, a.schoolId, body.targetType ?? a.targetType, body.targetValue !== undefined ? body.targetValue : a.targetValue);
  const [na] = await db.update(announcements).set(body).where(eq(announcements.id, a.id)).returning();
  res.json(na);
});

lifeRouter.delete('/announcements/:id', requireRole(...STAFF), async (req, res) => {
  const [a] = await db.select().from(announcements).where(eq(announcements.id, parse(zId, req.params.id)));
  if (!a) throw notFound();
  assertSameSchool(me(req), a.schoolId);
  if (me(req).role === 'TEACHER' && a.authorId !== me(req).id) throw forbidden();
  await db.delete(announcements).where(eq(announcements.id, a.id));
  res.status(204).end();
});

lifeRouter.post('/announcements/:id/read', async (req, res) => {
  await db.insert(announcementReads).values({ announcementId: parse(zId, req.params.id), userId: me(req).id }).onConflictDoNothing();
  res.json({ ok: true });
});

// ─── Messagerie parent ↔ école ──────────────────────────────────
async function loadConversation(u: AuthUser, id: string) {
  const [c] = await db.select().from(conversations).where(eq(conversations.id, id));
  if (!c) throw notFound('Conversation introuvable');
  const ok = c.parentId === u.id || c.staffId === u.id || ((u.role === 'SCHOOL_ADMIN' && u.schoolId === c.schoolId) || u.role === 'SUPER_ADMIN');
  if (!ok) throw forbidden();
  return c;
}

/** Interlocuteurs possibles pour un parent : enseignants de l'enfant + administration. */
lifeRouter.get('/conversations/contacts', requireRole('PARENT'), async (req, res) => {
  const { studentId } = parse(z.object({ studentId: zId }), req.query);
  const st = await assertStudentAccess(me(req), studentId);
  const teachers = st.classId ? await db.select({ id: users.id, firstName: users.firstName, lastName: users.lastName, subject: schema.subjects.name })
    .from(classSubjects).innerJoin(users, eq(users.id, classSubjects.teacherId)).innerJoin(schema.subjects, eq(schema.subjects.id, classSubjects.subjectId))
    .where(eq(classSubjects.classId, st.classId)) : [];
  const admins = await db.select({ id: users.id, firstName: users.firstName, lastName: users.lastName }).from(users)
    .where(and(eq(users.schoolId, st.schoolId), eq(users.role, 'SCHOOL_ADMIN'), eq(users.isActive, true)));
  const map = new Map<string, { id: string; name: string; role: string; subjects: string[] }>();
  for (const t of teachers) {
    const e = map.get(t.id) ?? { id: t.id, name: `${t.firstName} ${t.lastName}`, role: 'Enseignant', subjects: [] };
    e.subjects.push(t.subject); map.set(t.id, e);
  }
  for (const a of admins) map.set(a.id, { id: a.id, name: `${a.firstName} ${a.lastName}`, role: 'Administration', subjects: [] });
  res.json([...map.values()]);
});

lifeRouter.get('/conversations', async (req, res) => {
  const u = me(req);
  const cond = u.role === 'PARENT' ? eq(conversations.parentId, u.id)
    : u.role === 'TEACHER' ? eq(conversations.staffId, u.id)
    : u.role === 'SCHOOL_ADMIN' ? eq(conversations.schoolId, u.schoolId!) : sql`true`;
  const studentFilter = req.query.studentId ? eq(conversations.studentId, String(req.query.studentId)) : sql`true`;
  const rows = await db.select({
    c: conversations, sf: students.firstName, sl: students.lastName,
    unread: sql<number>`(select count(*)::int from messages m where m.conversation_id = "conversations"."id" and m.sender_id <> ${u.id} and m.read_at is null)`,
    last: sql<string>`(select body from messages m where m.conversation_id = "conversations"."id" order by created_at desc limit 1)`,
    parentName: sql<string>`(select first_name || ' ' || last_name from users x where x.id = "conversations"."parent_id")`,
    staffName: sql<string>`(select first_name || ' ' || last_name from users x where x.id = "conversations"."staff_id")`,
  }).from(conversations).innerJoin(students, eq(students.id, conversations.studentId))
    .where(and(cond, studentFilter)).orderBy(desc(conversations.lastMessageAt)).limit(200);
  res.json(rows.map((r) => ({ ...r.c, studentName: `${r.sf} ${r.sl}`, unread: r.unread, lastMessage: r.last, parentName: r.parentName, staffName: r.staffName })));
});

lifeRouter.post('/conversations', async (req, res) => {
  const u = me(req);
  const body = parse(z.object({ studentId: zId, staffId: zId.optional(), parentId: zId.optional(), subject: z.string().min(2).max(150), body: z.string().min(1).max(5000) }), req.body);
  const st = await assertStudentAccess(u, body.studentId);
  let parentId: string, staffId: string;
  if (u.role === 'PARENT') {
    if (!body.staffId) throw badRequest('Choisissez un destinataire');
    const [s] = await db.select().from(users).where(eq(users.id, body.staffId));
    if (!s || s.schoolId !== st.schoolId || !['TEACHER', 'SCHOOL_ADMIN'].includes(s.role)) throw badRequest('Destinataire invalide');
    parentId = u.id; staffId = s.id;
  } else {
    if (!body.parentId) throw badRequest('Choisissez le parent');
    const [g] = await db.select().from(guardianships).where(and(eq(guardianships.parentId, body.parentId), eq(guardianships.studentId, st.id), eq(guardianships.isActive, true)));
    if (!g) throw badRequest('Ce parent n’est pas rattaché à l’élève');
    parentId = body.parentId; staffId = u.id;
  }
  const c = await db.transaction(async (tx) => {
    const [c] = await tx.insert(conversations).values({ schoolId: st.schoolId, studentId: st.id, parentId, staffId, subject: body.subject }).returning();
    await tx.insert(messages).values({ conversationId: c.id, senderId: u.id, body: body.body });
    return c;
  });
  const to = u.id === parentId ? staffId : parentId;
  await notify([{ userId: to, studentId: st.id, type: 'MESSAGE', title: `Nouveau message : ${body.subject}`, body: body.body.slice(0, 140), data: { conversationId: c.id } }]);
  res.status(201).json(c);
});

lifeRouter.get('/conversations/:id/messages', async (req, res) => {
  const u = me(req);
  const c = await loadConversation(u, parse(zId, req.params.id));
  const rows = await db.select({ m: messages, f: users.firstName, l: users.lastName, role: users.role }).from(messages)
    .innerJoin(users, eq(users.id, messages.senderId)).where(eq(messages.conversationId, c.id)).orderBy(asc(messages.createdAt));
  await db.update(messages).set({ readAt: new Date() }).where(and(eq(messages.conversationId, c.id), ne(messages.senderId, u.id), isNull(messages.readAt)));
  res.json({ conversation: c, messages: rows.map((r) => ({ ...r.m, senderName: `${r.f} ${r.l}`, senderRole: r.role, mine: r.m.senderId === u.id })) });
});

lifeRouter.post('/conversations/:id/messages', async (req, res) => {
  const u = me(req);
  const c = await loadConversation(u, parse(zId, req.params.id));
  const { body } = parse(z.object({ body: z.string().min(1).max(5000) }), req.body);
  const [m] = await db.insert(messages).values({ conversationId: c.id, senderId: u.id, body }).returning();
  await db.update(conversations).set({ lastMessageAt: new Date() }).where(eq(conversations.id, c.id));
  const to = u.id === c.parentId ? c.staffId : c.parentId;
  await notify([{ userId: to, studentId: c.studentId, type: 'MESSAGE', title: `Message : ${c.subject}`, body: body.slice(0, 140), data: { conversationId: c.id } }]);
  res.status(201).json(m);
});

// ─── Notifications ──────────────────────────────────────────────
lifeRouter.get('/notifications', async (req, res) => {
  const u = me(req);
  const rows = await db.select().from(notifications).where(eq(notifications.userId, u.id)).orderBy(desc(notifications.createdAt)).limit(100);
  const [{ n }] = await db.select({ n: count() }).from(notifications).where(and(eq(notifications.userId, u.id), isNull(notifications.readAt)));
  res.json({ unread: n, items: rows });
});
lifeRouter.post('/notifications/read-all', async (req, res) => {
  await db.update(notifications).set({ readAt: new Date() }).where(and(eq(notifications.userId, me(req).id), isNull(notifications.readAt)));
  res.json({ ok: true });
});
lifeRouter.post('/notifications/:id/read', async (req, res) => {
  await db.update(notifications).set({ readAt: new Date() }).where(and(eq(notifications.id, parse(zId, req.params.id)), eq(notifications.userId, me(req).id)));
  res.json({ ok: true });
});

// ─── Fichiers joints ────────────────────────────────────────────
const OWNER_TYPES = ['homework', 'resource', 'announcement', 'attendance', 'student', 'lesson'] as const;

/** Vérifie le droit d'écrire (write) ou de lire un fichier rattaché à un objet. Renvoie l'établissement. */
async function checkOwner(u: AuthUser, ownerType: string, ownerId: string, write: boolean): Promise<string> {
  switch (ownerType) {
    case 'homework':
    case 'resource': {
      const [o] = ownerType === 'homework'
        ? await db.select({ cs: homework.classSubjectId, publishAt: sql<Date | null>`null` }).from(homework).where(eq(homework.id, ownerId))
        : await db.select({ cs: resources.classSubjectId, publishAt: resources.publishAt }).from(resources).where(eq(resources.id, ownerId));
      if (!o) throw notFound();
      // Ressource programmée (corrigé, sujet d'examen) : invisible des familles avant sa date de publication
      if ((u.role === 'PARENT' || u.role === 'STUDENT') && o.publishAt && new Date(o.publishAt) > new Date()) throw notFound();
      const [cs] = await db.select().from(classSubjects).where(eq(classSubjects.id, o.cs));
      if (write) return (await assertClassSubjectWrite(u, o.cs)).cls.schoolId;
      return (await assertClassAccess(u, cs.classId)).schoolId;
    }
    case 'lesson': {
      // Pièce jointe d'une leçon (espace élève) : l'enseignant de la matière écrit, la classe lit une fois le cours publié
      const [l] = await db.select({ l: schema.courseLessons, c: schema.courses }).from(schema.courseLessons)
        .innerJoin(schema.courses, eq(schema.courses.id, schema.courseLessons.courseId)).where(eq(schema.courseLessons.id, ownerId));
      if (!l) throw notFound();
      if (write) return (await assertClassSubjectWrite(u, l.c.classSubjectId)).cls.schoolId;
      if (u.role === 'STUDENT' && (l.c.status !== 'PUBLISHED' || !l.l.published || (l.c.publishAt && l.c.publishAt > new Date()))) throw notFound();
      const [cs] = await db.select().from(classSubjects).where(eq(classSubjects.id, l.c.classSubjectId));
      return (await assertClassAccess(u, cs.classId)).schoolId;
    }
    case 'announcement': {
      if (u.role === 'STUDENT') throw forbidden();
      const [a] = await db.select().from(announcements).where(eq(announcements.id, ownerId));
      if (!a) throw notFound();
      if (write && u.role === 'PARENT') throw forbidden();
      if (write && u.role === 'TEACHER' && a.authorId !== u.id) throw forbidden('Seul l’auteur de l’annonce peut modifier ses pièces jointes');
      if (u.role === 'PARENT' && !(await announcementsForParent(u.id)).some((x) => x.id === a.id)) throw forbidden();
      if (u.role !== 'PARENT') assertSameSchool(u, a.schoolId);
      return a.schoolId;
    }
    case 'attendance': {
      const [a] = await db.select().from(attendance).where(eq(attendance.id, ownerId));
      if (!a) throw notFound();
      if (write && u.role !== 'PARENT') throw forbidden('Le justificatif est déposé par le parent');
      return (await assertStudentAccess(u, a.studentId)).schoolId;
    }
    case 'student': {
      if (write && !['SCHOOL_ADMIN', 'SUPER_ADMIN'].includes(u.role)) throw forbidden();
      if (u.role === 'STUDENT') throw forbidden();
      return (await assertStudentAccess(u, ownerId)).schoolId;
    }
    default:
      throw badRequest('Type de rattachement inconnu');
  }
}

/** Les fichiers sont reçus avant l'ouverture de la transaction (voir app.ts) : un envoi lent n'occupe pas de connexion. */
lifeRouter.post('/files', async (req, res) => {
  const body = parse(z.object({ ownerType: z.enum(OWNER_TYPES), ownerId: zId }), req.body);
  const uploaded = (req.files as Express.Multer.File[] | undefined) ?? [];
  try {
    if (!uploaded.length) throw badRequest('Aucun fichier reçu');
    const schoolId = await checkOwner(me(req), body.ownerType, body.ownerId, true);
    if (body.ownerType === 'student' && !uploaded[0].mimetype.startsWith('image/')) throw badRequest('La photo doit être une image');
    for (const f of uploaded) {
      if (!(await contentMatchesType(f.path, f.mimetype))) throw badRequest(`Le contenu de « ${f.originalname} » ne correspond pas à son type déclaré`);
    }
    const rows = await db.insert(files).values(uploaded.map((f) => ({
      schoolId, ownerType: body.ownerType, ownerId: body.ownerId, filename: Buffer.from(f.originalname, 'latin1').toString('utf8'),
      mimeType: f.mimetype, size: f.size, storagePath: path.relative(path.resolve(config.uploadDir), path.resolve(f.path)).split(path.sep).join('/'), uploadedBy: me(req).id,
    }))).returning();
    if (body.ownerType === 'student') await db.update(students).set({ photoFileId: rows[0].id }).where(eq(students.id, body.ownerId));
    res.status(201).json(rows.map((r) => ({ id: r.id, filename: r.filename, size: r.size, mimeType: r.mimeType })));
  } catch (e) {
    uploaded.forEach((f) => fs.rm(f.path, () => undefined));
    throw e;
  }
});

lifeRouter.get('/files/:id', async (req, res) => {
  const [f] = await db.select().from(files).where(eq(files.id, parse(zId, req.params.id)));
  if (!f) throw notFound('Fichier introuvable');
  await checkOwner(me(req), f.ownerType, f.ownerId, false);
  const abs = storagePath(f.storagePath);
  if (!fs.existsSync(abs)) throw notFound(config.nodeRole === 'edge' ? 'Fichier pas encore synchronisé depuis le serveur central' : 'Fichier absent du stockage');
  res.setHeader('Content-Type', f.mimeType);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
  res.setHeader('Content-Disposition', `${req.query.download ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(f.filename)}`);
  res.setHeader('Cache-Control', 'private, max-age=86400');
  fs.createReadStream(abs).pipe(res);
});

lifeRouter.delete('/files/:id', async (req, res) => {
  const [f] = await db.select().from(files).where(eq(files.id, parse(zId, req.params.id)));
  if (!f) throw notFound();
  await checkOwner(me(req), f.ownerType, f.ownerId, true);
  await db.delete(files).where(eq(files.id, f.id));
  fs.rm(storagePath(f.storagePath), () => undefined);
  res.status(204).end();
});
