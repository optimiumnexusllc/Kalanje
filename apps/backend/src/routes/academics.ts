import { Router } from 'express';
import { z } from 'zod';
import { and, asc, desc, eq, gte, inArray, isNull, lte, sql, type SQL } from 'drizzle-orm';
import { db, schema } from '../db/index.js';
import { parse, zDate, zId, zTime } from '../lib/validate.js';
import { badRequest, forbidden, notFound } from '../lib/errors.js';
import { STAFF, me, requireRole } from '../middleware/auth.js';
import { assertClassAccess, assertClassSubjectWrite, assertStudentAccess, guardiansOf, visibleClassIds } from '../lib/access.js';
import { computeClassReport, computeStudentReport } from '../lib/grades.js';
import { notify } from '../lib/notify.js';
import { audit } from '../lib/audit.js';
import { parseCsv } from '../lib/csv.js';
import { reportCardPdf, sendPdf, timetablePdf } from '../lib/pdf.js';
import { documentBranding } from '../lib/branding.js';

const { assessments, grades, classSubjects, subjects, students, periods, reportComments, homework, resources, timetableSlots,
  classes, users, schools, academicYears, attendance, files } = schema;
export const academicsRouter = Router();

async function loadAssessment(id: string) {
  const [a] = await db.select().from(assessments).where(eq(assessments.id, id));
  if (!a) throw notFound('Évaluation introuvable');
  return a;
}

async function subjectLabel(classSubjectId: string) {
  const [r] = await db.select({ s: subjects.name, c: classes.name, classId: classes.id }).from(classSubjects)
    .innerJoin(subjects, eq(subjects.id, classSubjects.subjectId)).innerJoin(classes, eq(classes.id, classSubjects.classId))
    .where(eq(classSubjects.id, classSubjectId));
  return r;
}

async function notifyClassParents(classId: string, build: (s: { id: string; firstName: string }) => { type: 'GRADE' | 'HOMEWORK' | 'RESOURCE'; title: string; body: string; data?: Record<string, unknown>; sms?: boolean }) {
  const roster = await db.select({ id: students.id, firstName: students.firstName }).from(students)
    .where(and(eq(students.classId, classId), eq(students.status, 'ACTIVE')));
  const links = await guardiansOf(roster.map((s) => s.id));
  await notify(links.map((l) => {
    const st = roster.find((s) => s.id === l.studentId)!;
    return { userId: l.parentId, studentId: st.id, ...build(st) };
  }));
}

// ─── Évaluations ────────────────────────────────────────────────
const zAssessment = z.object({
  classSubjectId: zId, periodId: zId, title: z.string().min(2), type: z.enum(['DEVOIR', 'INTERROGATION', 'COMPOSITION']).default('DEVOIR'),
  date: zDate, maxScore: z.number().min(1).max(100).default(20), weight: z.number().min(0.1).max(10).default(1),
});

academicsRouter.get('/assessments', requireRole(...STAFF), async (req, res) => {
  const { classSubjectId, periodId } = parse(z.object({ classSubjectId: zId, periodId: zId.optional() }), req.query);
  // Lecture : administration et tout enseignant de la classe (dont le professeur principal)
  const [cs] = await db.select().from(classSubjects).where(eq(classSubjects.id, classSubjectId));
  if (!cs) throw notFound('Matière de classe introuvable');
  await assertClassAccess(me(req), cs.classId);
  const rows = await db.select().from(assessments).where(and(eq(assessments.classSubjectId, cs.id), ...(periodId ? [eq(assessments.periodId, periodId)] : [])))
    .orderBy(desc(assessments.date));
  res.json(rows);
});

/**
 * Période clôturée : les bulletins sont édités, les notes sont figées. Seule l'administration peut encore
 * corriger (chaque correction est tracée dans le journal d'audit).
 */
async function assertPeriodOpen(req: Parameters<Parameters<typeof academicsRouter.put>[1]>[0], periodId: string) {
  const [p] = await db.select({ isClosed: periods.isClosed, name: periods.name }).from(periods).where(eq(periods.id, periodId));
  if (!p) throw notFound('Période introuvable');
  if (p.isClosed && !['SCHOOL_ADMIN', 'SUPER_ADMIN'].includes(me(req).role)) throw badRequest(`La période « ${p.name} » est clôturée : seule l’administration peut corriger.`);
  return p.isClosed;
}

academicsRouter.post('/assessments', requireRole(...STAFF), async (req, res) => {
  const body = parse(zAssessment, req.body);
  await assertClassSubjectWrite(me(req), body.classSubjectId);
  const [p] = await db.select().from(periods).where(eq(periods.id, body.periodId));
  if (!p) throw notFound('Période introuvable');
  if (p.isClosed) throw badRequest('Cette période est clôturée');
  const [a] = await db.insert(assessments).values({ ...body, createdBy: me(req).id }).returning();
  res.status(201).json(a);
});

academicsRouter.patch('/assessments/:id', requireRole(...STAFF), async (req, res) => {
  const a = await loadAssessment(parse(zId, req.params.id));
  await assertClassSubjectWrite(me(req), a.classSubjectId);
  const closed = await assertPeriodOpen(req, a.periodId);
  const body = parse(zAssessment.omit({ classSubjectId: true, periodId: true }).partial(), req.body);
  if (body.maxScore !== undefined && body.maxScore !== a.maxScore) {
    const [{ top }] = await db.select({ top: sql<number | null>`max(${grades.score})` }).from(grades).where(eq(grades.assessmentId, a.id));
    if (top !== null && top > body.maxScore) throw badRequest(`Des notes dépassent le nouveau barème (${top} > ${body.maxScore})`);
  }
  const [na] = await db.update(assessments).set(body).where(eq(assessments.id, a.id)).returning();
  if (a.status === 'PUBLISHED' || closed) await audit(req, { action: 'UPDATE', entity: 'assessment', entityId: a.id, before: a, after: na });
  res.json(na);
});

academicsRouter.delete('/assessments/:id', requireRole(...STAFF), async (req, res) => {
  const a = await loadAssessment(parse(zId, req.params.id));
  await assertClassSubjectWrite(me(req), a.classSubjectId);
  await assertPeriodOpen(req, a.periodId);
  if (a.status === 'PUBLISHED' && me(req).role === 'TEACHER') throw forbidden('Une évaluation publiée ne peut être supprimée que par l’administration');
  await db.delete(assessments).where(eq(assessments.id, a.id));
  await audit(req, { action: 'DELETE', entity: 'assessment', entityId: a.id, before: a });
  res.status(204).end();
});

/** Feuille de notes : tous les élèves de la classe avec leur note éventuelle. */
academicsRouter.get('/assessments/:id/grades', requireRole(...STAFF), async (req, res) => {
  const a = await loadAssessment(parse(zId, req.params.id));
  const { cls } = await assertClassSubjectWrite(me(req), a.classSubjectId);
  const roster = await db.select().from(students).where(and(eq(students.classId, cls.id), eq(students.status, 'ACTIVE')))
    .orderBy(asc(students.lastName), asc(students.firstName));
  const gs = await db.select().from(grades).where(eq(grades.assessmentId, a.id));
  res.json({
    assessment: a,
    rows: roster.map((s) => {
      const g = gs.find((x) => x.studentId === s.id);
      return { studentId: s.id, matricule: s.matricule, firstName: s.firstName, lastName: s.lastName, score: g?.score ?? null, absent: g?.absent ?? false, comment: g?.comment ?? null };
    }),
  });
});

const zGradeRow = z.object({ studentId: zId, score: z.number().min(0).nullable(), absent: z.boolean().default(false), comment: z.string().max(300).nullable().optional() });

async function saveGrades(req: Parameters<Parameters<typeof academicsRouter.put>[1]>[0], a: typeof assessments.$inferSelect, rows: z.infer<typeof zGradeRow>[]) {
  for (const r of rows) if (r.score !== null && r.score > a.maxScore) throw badRequest(`Note supérieure au barème (${a.maxScore})`);
  const { cls } = await assertClassSubjectWrite(me(req), a.classSubjectId);
  const closed = await assertPeriodOpen(req, a.periodId);
  const roster = new Set((await db.select({ id: students.id }).from(students).where(eq(students.classId, cls.id))).map((s) => s.id));
  for (const r of rows) if (!roster.has(r.studentId)) throw badRequest('Élève hors de la classe');
  const existing = await db.select().from(grades).where(eq(grades.assessmentId, a.id));
  const changes: { studentId: string; before: number | null; after: number | null }[] = [];
  await db.transaction(async (tx) => {
    for (const r of rows) {
      const ex = existing.find((g) => g.studentId === r.studentId);
      const score = r.absent ? null : r.score;
      if (ex && ex.score === score && ex.absent === r.absent && (ex.comment ?? null) === (r.comment ?? null)) continue;
      if (ex) {
        await tx.update(grades).set({ score, absent: r.absent, comment: r.comment ?? null, updatedAt: new Date() }).where(eq(grades.id, ex.id));
        if (ex.score !== score || ex.absent !== r.absent) changes.push({ studentId: r.studentId, before: ex.score, after: score });
      } else {
        await tx.insert(grades).values({ assessmentId: a.id, studentId: r.studentId, score, absent: r.absent, comment: r.comment ?? null });
      }
    }
  });
  // Toute modification d'une note déjà publiée est tracée et signalée au parent
  if ((a.status === 'PUBLISHED' || closed) && changes.length) {
    for (const c of changes) await audit(req, { action: 'GRADE_CHANGE', entity: 'grade', entityId: `${a.id}:${c.studentId}`, before: { score: c.before }, after: { score: c.after } });
    const lbl = await subjectLabel(a.classSubjectId);
    const links = await guardiansOf(changes.map((c) => c.studentId));
    await notify(links.map((l) => ({ userId: l.parentId, studentId: l.studentId, type: 'GRADE' as const,
      title: `Note modifiée — ${lbl.s}`, body: `« ${a.title} » : nouvelle note ${changes.find((c) => c.studentId === l.studentId)?.after ?? 'absent'}/${a.maxScore}`, data: { assessmentId: a.id } })));
  }
  return changes.length;
}

academicsRouter.put('/assessments/:id/grades', requireRole(...STAFF), async (req, res) => {
  const a = await loadAssessment(parse(zId, req.params.id));
  const rows = parse(z.array(zGradeRow).max(200), req.body);
  const changed = await saveGrades(req, a, rows);
  res.json({ ok: true, changed });
});

/** Import des notes au format CSV : matricule;note[;appreciation]  (note vide ou « abs » = absent). */
academicsRouter.post('/assessments/:id/grades/import', requireRole(...STAFF), async (req, res) => {
  const a = await loadAssessment(parse(zId, req.params.id));
  const { cls } = await assertClassSubjectWrite(me(req), a.classSubjectId);
  const { csv } = parse(z.object({ csv: z.string().min(3) }), req.body);
  const roster = await db.select().from(students).where(eq(students.classId, cls.id));
  const errors: { line: number; error: string }[] = [];
  const rows: z.infer<typeof zGradeRow>[] = [];
  parseCsv(csv).forEach((r, i) => {
    const st = roster.find((s) => s.matricule === r.matricule);
    if (!st) return errors.push({ line: i + 2, error: `matricule inconnu « ${r.matricule} »` });
    const raw = (r.note ?? '').replace(',', '.').trim().toLowerCase();
    const absent = raw === '' || raw === 'abs' || raw === 'a';
    const score = absent ? null : Number(raw);
    if (!absent && (Number.isNaN(score) || score! < 0 || score! > a.maxScore)) return errors.push({ line: i + 2, error: `note invalide « ${r.note} »` });
    rows.push({ studentId: st.id, score, absent, comment: r.appreciation || null });
  });
  const changed = rows.length ? await saveGrades(req, a, rows) : 0;
  res.json({ imported: rows.length, changed, errors });
});

academicsRouter.post('/assessments/:id/publish', requireRole(...STAFF), async (req, res) => {
  const a = await loadAssessment(parse(zId, req.params.id));
  await assertClassSubjectWrite(me(req), a.classSubjectId);
  await assertPeriodOpen(req, a.periodId);
  if (a.status === 'PUBLISHED') return res.json(a);
  const [na] = await db.update(assessments).set({ status: 'PUBLISHED', publishedAt: new Date() }).where(eq(assessments.id, a.id)).returning();
  const lbl = await subjectLabel(a.classSubjectId);
  const gs = await db.select().from(grades).where(eq(grades.assessmentId, a.id));
  const links = await guardiansOf(gs.map((g) => g.studentId));
  const names = new Map((await db.select({ id: students.id, f: students.firstName }).from(students)
    .where(inArray(students.id, gs.length ? gs.map((g) => g.studentId) : ['00000000-0000-0000-0000-000000000000']))).map((s) => [s.id, s.f]));
  await notify(links.map((l) => {
    const g = gs.find((x) => x.studentId === l.studentId)!;
    return { userId: l.parentId, studentId: l.studentId, type: 'GRADE' as const, sms: true,
      title: `Nouvelle note — ${names.get(l.studentId)}`,
      body: `${lbl.s} · ${a.title} : ${g.absent ? 'absent(e)' : `${String(g.score).replace('.', ',')}/${a.maxScore}`}`, data: { assessmentId: a.id } };
  }));
  await audit(req, { action: 'PUBLISH', entity: 'assessment', entityId: a.id });
  res.json(na);
});

// ─── Résultats & bulletins ──────────────────────────────────────
academicsRouter.get('/classes/:id/report', requireRole(...STAFF), async (req, res) => {
  const cls = await assertClassAccess(me(req), parse(zId, req.params.id));
  const { periodId, includeDrafts } = parse(z.object({ periodId: zId, includeDrafts: z.enum(['true', 'false']).optional() }), req.query);
  res.json(await computeClassReport(cls.id, periodId, { includeDrafts: includeDrafts === 'true' }));
});

academicsRouter.put('/report-comments', requireRole(...STAFF), async (req, res) => {
  const body = parse(z.object({ studentId: zId, periodId: zId, classSubjectId: zId.nullable(), comment: z.string().max(500) }), req.body);
  const st = await assertStudentAccess(me(req), body.studentId);
  if (!st.classId) throw badRequest('Élève sans classe');
  const [cls] = await db.select().from(classes).where(eq(classes.id, st.classId));
  const [per] = await db.select().from(periods).where(eq(periods.id, body.periodId));
  if (!per || per.schoolId !== st.schoolId || per.yearId !== cls.yearId) throw badRequest('Période étrangère à la classe de l’élève');
  await assertPeriodOpen(req, per.id);
  if (body.classSubjectId) {
    const { cs } = await assertClassSubjectWrite(me(req), body.classSubjectId);
    if (cs.classId !== st.classId) throw badRequest('Matière étrangère à la classe de l’élève');
  } else if (me(req).role === 'TEACHER') {
    if (cls.mainTeacherId !== me(req).id) throw forbidden('Seul le professeur principal saisit l’appréciation générale');
  }
  const [match] = await db.select().from(reportComments).where(and(eq(reportComments.studentId, body.studentId), eq(reportComments.periodId, body.periodId),
    body.classSubjectId ? eq(reportComments.classSubjectId, body.classSubjectId) : isNull(reportComments.classSubjectId)));
  const [r] = match
    ? await db.update(reportComments).set({ comment: body.comment, authorId: me(req).id, updatedAt: new Date() }).where(eq(reportComments.id, match.id)).returning()
    : await db.insert(reportComments).values({ ...body, authorId: me(req).id }).returning();
  res.json(r);
});

/** Bulletin PDF — accessible à l'administration, aux enseignants de la classe et aux parents de l'élève. */
academicsRouter.get('/students/:id/report-card.pdf', async (req, res) => {
  const st = await assertStudentAccess(me(req), parse(zId, req.params.id));
  const { periodId, lang } = parse(z.object({ periodId: zId, lang: z.enum(['fr', 'ar', 'bilingue']).optional() }), req.query);
  const rep = await computeStudentReport(st.id, periodId);
  if (!rep?.student) throw notFound('Aucun résultat pour cette période');
  const [school] = await db.select().from(schools).where(eq(schools.id, st.schoolId));
  const [year] = await db.select().from(academicYears).where(eq(academicYears.id, rep.yearId));
  const [p] = await db.select().from(periods).where(eq(periods.id, periodId));
  const att = await db.select().from(attendance).where(and(eq(attendance.studentId, st.id), gte(attendance.date, p.startDate), lte(attendance.date, p.endDate)));
  const brand = await documentBranding(st.schoolId);
  // Langue : choix explicite, sinon réglage de l'établissement (bilingue par défaut si l'arabe est activé)
  const language = lang ?? school.settings.reportCardLanguage ?? (school.settings.languages?.includes('ar') ? 'bilingue' : 'fr');
  sendPdf(res, `bulletin-${st.matricule}-${p.name.replace(/\s/g, '-')}${language === 'fr' ? '' : `-${language}`}.pdf`, (doc) => reportCardPdf(doc, {
    brand, lang: language,
    school: { ...school, nameAr: school.settings.nameAr ?? null }, yearLabel: year.label, report: rep, student: rep.student!, showRank: school.settings.showRank,
    attendance: {
      absences: att.filter((a) => a.type === 'ABSENCE').length,
      unjustified: att.filter((a) => a.type === 'ABSENCE' && a.justificationStatus !== 'ACCEPTED').length,
      lates: att.filter((a) => a.type === 'RETARD').length,
    },
  }));
});

// ─── Devoirs ────────────────────────────────────────────────────
const zHomework = z.object({ classSubjectId: zId, title: z.string().min(2), description: z.string().max(5000).optional().nullable(), dueDate: zDate });

/** Liste des devoirs avec matière, classe et pièces jointes. */
export async function listHomework(conds: SQL[]) {
  const rows = await db.select({ h: homework, s: subjects, c: classes, cs: classSubjects }).from(homework)
    .innerJoin(classSubjects, eq(classSubjects.id, homework.classSubjectId)).innerJoin(subjects, eq(subjects.id, classSubjects.subjectId))
    .innerJoin(classes, eq(classes.id, classSubjects.classId)).where(and(...conds)).orderBy(asc(homework.dueDate)).limit(500);
  const att = rows.length ? await db.select().from(files).where(and(eq(files.ownerType, 'homework'), inArray(files.ownerId, rows.map((r) => r.h.id)))) : [];
  return rows.map((r) => ({
    ...r.h, subjectName: r.s.name, color: r.s.color, classId: r.c.id, className: r.c.name,
    attachments: att.filter((f) => f.ownerId === r.h.id).map((f) => ({ id: f.id, filename: f.filename, size: f.size, mimeType: f.mimeType })),
  }));
}

academicsRouter.get('/homework', async (req, res) => {
  const u = me(req);
  const q = parse(z.object({ classId: zId.optional(), classSubjectId: zId.optional(), from: zDate.optional(), to: zDate.optional() }), req.query);
  const visible = await visibleClassIds(u);
  const conds: SQL[] = [];
  if (q.classId) { await assertClassAccess(u, q.classId); conds.push(eq(classes.id, q.classId)); }
  else if (visible !== 'ALL') { if (!visible.length) return res.json([]); conds.push(inArray(classes.id, visible)); }
  else if (u.schoolId) conds.push(eq(classes.schoolId, u.schoolId));
  if (q.classSubjectId) conds.push(eq(homework.classSubjectId, q.classSubjectId));
  if (q.from) conds.push(gte(homework.dueDate, q.from));
  if (q.to) conds.push(lte(homework.dueDate, q.to));
  res.json(await listHomework(conds));
});

academicsRouter.post('/homework', requireRole(...STAFF), async (req, res) => {
  const body = parse(zHomework, req.body);
  const { cls } = await assertClassSubjectWrite(me(req), body.classSubjectId);
  const [h] = await db.insert(homework).values({ ...body, createdBy: me(req).id }).returning();
  const lbl = await subjectLabel(body.classSubjectId);
  const due = new Date(body.dueDate).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
  await notifyClassParents(cls.id, (s) => ({ type: 'HOMEWORK', title: `Nouveau devoir — ${s.firstName}`, body: `${lbl.s} : ${body.title} (pour le ${due})`, data: { homeworkId: h.id } }));
  res.status(201).json(h);
});

academicsRouter.patch('/homework/:id', requireRole(...STAFF), async (req, res) => {
  const [h] = await db.select().from(homework).where(eq(homework.id, parse(zId, req.params.id)));
  if (!h) throw notFound();
  await assertClassSubjectWrite(me(req), h.classSubjectId);
  const [nh] = await db.update(homework).set(parse(zHomework.omit({ classSubjectId: true }).partial(), req.body)).where(eq(homework.id, h.id)).returning();
  res.json(nh);
});

academicsRouter.delete('/homework/:id', requireRole(...STAFF), async (req, res) => {
  const [h] = await db.select().from(homework).where(eq(homework.id, parse(zId, req.params.id)));
  if (!h) throw notFound();
  await assertClassSubjectWrite(me(req), h.classSubjectId);
  await db.delete(homework).where(eq(homework.id, h.id));
  res.status(204).end();
});

// ─── Exercices, corrigés, supports de cours ─────────────────────
const zResource = z.object({
  classSubjectId: zId, kind: z.enum(['EXERCICE', 'CORRIGE', 'COURS']).default('EXERCICE'), title: z.string().min(2),
  description: z.string().max(5000).optional().nullable(), relatedResourceId: zId.optional().nullable(), publishAt: z.string().datetime().optional(),
});

export async function listResources(conds: SQL[], onlyPublished: boolean) {
  const rows = await db.select({ r: resources, s: subjects, c: classes }).from(resources)
    .innerJoin(classSubjects, eq(classSubjects.id, resources.classSubjectId)).innerJoin(subjects, eq(subjects.id, classSubjects.subjectId))
    .innerJoin(classes, eq(classes.id, classSubjects.classId))
    .where(and(...conds, ...(onlyPublished ? [lte(resources.publishAt, new Date())] : []))).orderBy(desc(resources.publishAt)).limit(500);
  const att = rows.length ? await db.select().from(files).where(and(eq(files.ownerType, 'resource'), inArray(files.ownerId, rows.map((r) => r.r.id)))) : [];
  return rows.map((r) => ({
    ...r.r, subjectName: r.s.name, color: r.s.color, classId: r.c.id, className: r.c.name,
    attachments: att.filter((f) => f.ownerId === r.r.id).map((f) => ({ id: f.id, filename: f.filename, size: f.size, mimeType: f.mimeType })),
  }));
}

academicsRouter.get('/resources', async (req, res) => {
  const u = me(req);
  const q = parse(z.object({ classId: zId.optional(), kind: z.enum(['EXERCICE', 'CORRIGE', 'COURS']).optional() }), req.query);
  const visible = await visibleClassIds(u);
  const conds: SQL[] = [];
  if (q.classId) { await assertClassAccess(u, q.classId); conds.push(eq(classes.id, q.classId)); }
  else if (visible !== 'ALL') { if (!visible.length) return res.json([]); conds.push(inArray(classes.id, visible)); }
  else if (u.schoolId) conds.push(eq(classes.schoolId, u.schoolId));
  if (q.kind) conds.push(eq(resources.kind, q.kind));
  res.json(await listResources(conds, u.role === 'PARENT'));
});

academicsRouter.post('/resources', requireRole(...STAFF), async (req, res) => {
  const body = parse(zResource, req.body);
  const { cls } = await assertClassSubjectWrite(me(req), body.classSubjectId);
  const publishAt = body.publishAt ? new Date(body.publishAt) : new Date();
  const [r] = await db.insert(resources).values({ ...body, publishAt, createdBy: me(req).id }).returning();
  if (publishAt <= new Date()) {
    const lbl = await subjectLabel(body.classSubjectId);
    const kind = { EXERCICE: 'Nouvel exercice', CORRIGE: 'Corrigé disponible', COURS: 'Nouveau support de cours' }[body.kind];
    await notifyClassParents(cls.id, (s) => ({ type: 'RESOURCE', title: `${kind} — ${s.firstName}`, body: `${lbl.s} : ${body.title}`, data: { resourceId: r.id } }));
  }
  res.status(201).json(r);
});

academicsRouter.patch('/resources/:id', requireRole(...STAFF), async (req, res) => {
  const [r] = await db.select().from(resources).where(eq(resources.id, parse(zId, req.params.id)));
  if (!r) throw notFound();
  await assertClassSubjectWrite(me(req), r.classSubjectId);
  const body = parse(zResource.omit({ classSubjectId: true }).partial(), req.body);
  const [nr] = await db.update(resources).set({ ...body, publishAt: body.publishAt ? new Date(body.publishAt) : undefined }).where(eq(resources.id, r.id)).returning();
  res.json(nr);
});

academicsRouter.delete('/resources/:id', requireRole(...STAFF), async (req, res) => {
  const [r] = await db.select().from(resources).where(eq(resources.id, parse(zId, req.params.id)));
  if (!r) throw notFound();
  await assertClassSubjectWrite(me(req), r.classSubjectId);
  await db.delete(resources).where(eq(resources.id, r.id));
  res.status(204).end();
});

// ─── Emploi du temps ────────────────────────────────────────────
export async function timetableOf(classId: string) {
  const rows = await db.select({ t: timetableSlots, s: subjects, tf: users.firstName, tl: users.lastName }).from(timetableSlots)
    .innerJoin(classSubjects, eq(classSubjects.id, timetableSlots.classSubjectId)).innerJoin(subjects, eq(subjects.id, classSubjects.subjectId))
    .leftJoin(users, eq(users.id, classSubjects.teacherId)).where(eq(timetableSlots.classId, classId))
    .orderBy(asc(timetableSlots.dayOfWeek), asc(timetableSlots.startTime));
  return rows.map((r) => ({ ...r.t, subjectName: r.s.name, color: r.s.color, teacherName: r.tl ? `${r.tf?.[0]}. ${r.tl}` : null }));
}

academicsRouter.get('/timetable', async (req, res) => {
  const { classId } = parse(z.object({ classId: zId }), req.query);
  await assertClassAccess(me(req), classId);
  res.json(await timetableOf(classId));
});

academicsRouter.get('/classes/:id/timetable.pdf', async (req, res) => {
  const cls = await assertClassAccess(me(req), parse(zId, req.params.id));
  const [school] = await db.select().from(schools).where(eq(schools.id, cls.schoolId));
  const slots = await timetableOf(cls.id);
  const brand = await documentBranding(cls.schoolId);
  sendPdf(res, `emploi-du-temps-${cls.name.replace(/\s/g, '-')}.pdf`, (doc) => timetablePdf(doc, {
    brand,
    school, className: cls.name, slots: slots.map((s) => ({ ...s, subject: s.subjectName, teacher: s.teacherName })),
  }));
});

const zSlot = z.object({ classSubjectId: zId, dayOfWeek: z.number().int().min(1).max(6), startTime: zTime, endTime: zTime, room: z.string().optional().nullable() });

academicsRouter.post('/timetable', requireRole('SUPER_ADMIN', 'SCHOOL_ADMIN'), async (req, res) => {
  const body = parse(zSlot, req.body);
  if (body.endTime <= body.startTime) throw badRequest('L’heure de fin doit suivre l’heure de début');
  const { cls } = await assertClassSubjectWrite(me(req), body.classSubjectId);
  const clash = (await db.select().from(timetableSlots).where(and(eq(timetableSlots.classId, cls.id), eq(timetableSlots.dayOfWeek, body.dayOfWeek))))
    .find((s) => s.startTime < body.endTime && body.startTime < s.endTime);
  if (clash) throw badRequest(`Chevauchement avec le créneau ${clash.startTime}–${clash.endTime}`);
  const [s] = await db.insert(timetableSlots).values({ ...body, classId: cls.id }).returning();
  res.status(201).json(s);
});

academicsRouter.delete('/timetable/:id', requireRole('SUPER_ADMIN', 'SCHOOL_ADMIN'), async (req, res) => {
  const [s] = await db.select().from(timetableSlots).where(eq(timetableSlots.id, parse(zId, req.params.id)));
  if (!s) throw notFound();
  await assertClassAccess(me(req), s.classId);
  await db.delete(timetableSlots).where(eq(timetableSlots.id, s.id));
  res.status(204).end();
});
