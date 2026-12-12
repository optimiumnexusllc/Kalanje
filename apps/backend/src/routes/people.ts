import { Router, type Request } from 'express';
import { z } from 'zod';
import { and, asc, desc, eq, gt, ilike, inArray, isNull, or, sql, type SQL } from 'drizzle-orm';
import crypto from 'node:crypto';
import { adminDb, db, schema } from '../db/index.js';
import { parse, zDate, zId, zPhone } from '../lib/validate.js';
import { badRequest, conflict, forbidden, HttpError, notFound } from '../lib/errors.js';
import { config } from '../config.js';
import { ADMINS, STAFF, me, requireRole } from '../middleware/auth.js';
import { assertClassAccess, assertStudentAccess, schoolScope, teacherClassIds } from '../lib/access.js';
import { hashPassword, sha256, tempPassword } from '../lib/tokens.js';
import { audit } from '../lib/audit.js';
import { parseCsv } from '../lib/csv.js';
import { sendEmail, sendSms } from '../lib/notify.js';
import { revokeAllSessions } from './auth.js';

const { users, students, guardianships, classes, academicYears, parentLinkConsents, schools } = schema;
export const peopleRouter = Router();

const userOut = (u: typeof users.$inferSelect) => ({
  id: u.id, role: u.role, firstName: u.firstName, lastName: u.lastName, phone: u.phone, email: u.email,
  schoolId: u.schoolId, isActive: u.isActive, mustChangePassword: u.mustChangePassword, lastLoginAt: u.lastLoginAt, createdAt: u.createdAt,
});

// ─── Utilisateurs (enseignants, parents, administrateurs) ──────
const zUser = z.object({
  role: z.enum(['SCHOOL_ADMIN', 'TEACHER', 'PARENT']),
  firstName: z.string().min(1), lastName: z.string().min(1),
  phone: zPhone.optional().nullable(), email: z.string().email().transform((s) => s.toLowerCase()).optional().nullable(),
});

/** Crée un compte avec mot de passe provisoire (communiqué par SMS si possible). */
export async function createAccount(input: z.infer<typeof zUser>, schoolId: string, sendCredentials = true) {
  if (!input.phone && !input.email) throw badRequest('Téléphone ou e-mail obligatoire');
  const password = tempPassword();
  const [u] = await db.insert(users).values({
    ...input, phone: input.phone || null, email: input.email || null, schoolId, passwordHash: await hashPassword(password), mustChangePassword: true,
  }).returning();
  if (sendCredentials && u.phone) {
    await sendSms(u.phone, `Bienvenue sur Kalanje. Identifiant : ${u.phone} — mot de passe provisoire : ${password}`).catch(() => undefined);
  }
  return { user: u, temporaryPassword: password };
}

peopleRouter.get('/users', requireRole(...ADMINS), async (req, res) => {
  const sid = schoolScope(req);
  const role = req.query.role as string | undefined;
  const q = (req.query.q as string | undefined)?.trim();
  const conds: SQL[] = [];
  if (role === 'PARENT') {
    // Parents rattachés à au moins un élève de l'établissement, ou créés par lui
    conds.push(eq(users.role, 'PARENT'));
    conds.push(or(eq(users.schoolId, sid), sql`exists (select 1 from guardianships g join students s on s.id = g.student_id where g.parent_id = "users"."id" and s.school_id = ${sid})`)!);
  } else {
    conds.push(eq(users.schoolId, sid));
    if (role) conds.push(eq(users.role, role as 'TEACHER'));
  }
  if (q) conds.push(or(ilike(users.lastName, `%${q}%`), ilike(users.firstName, `%${q}%`), ilike(users.phone, `%${q}%`), ilike(users.email, `%${q}%`))!);
  const rows = await db.select({
    u: users,
    children: sql<number>`(select count(*)::int from guardianships g where g.parent_id = "users"."id" and g.is_active)`,
  }).from(users).where(and(...conds)).orderBy(asc(users.lastName), asc(users.firstName)).limit(500);
  res.json(rows.map((r) => ({ ...userOut(r.u), childrenCount: r.children })));
});

peopleRouter.post('/users', requireRole(...ADMINS), async (req, res) => {
  const sid = schoolScope(req);
  const body = parse(zUser, req.body);
  const { user, temporaryPassword } = await createAccount(body, sid);
  await audit(req, { action: 'CREATE', entity: 'user', entityId: user.id, after: userOut(user) });
  res.status(201).json({ ...userOut(user), temporaryPassword });
});

peopleRouter.get('/users/:id', requireRole(...ADMINS), async (req, res) => {
  const u = await manageableUser(req, parse(zId, req.params.id));
  const kids = await db.select({ g: guardianships, s: students, c: classes }).from(guardianships)
    .innerJoin(students, eq(students.id, guardianships.studentId)).leftJoin(classes, eq(classes.id, students.classId))
    .where(eq(guardianships.parentId, u.id));
  const sid = schoolScope(req);
  if (u.schoolId !== sid && !kids.some((k) => k.s.schoolId === sid) && me(req).role !== 'SUPER_ADMIN') throw forbidden();
  res.json({
    ...userOut(u),
    children: kids.map((k) => ({ guardianshipId: k.g.id, relationship: k.g.relationship, isActive: k.g.isActive, isPrimary: k.g.isPrimary,
      student: { id: k.s.id, firstName: k.s.firstName, lastName: k.s.lastName, matricule: k.s.matricule, className: k.c?.name ?? null, sameSchool: k.s.schoolId === sid } })),
  });
});

/**
 * Un administrateur ne gère que les comptes de son établissement : son personnel, et les parents
 * créés chez lui ou rattachés à l'un de ses élèves. Jamais un super-administrateur.
 */
/**
 * Un compte parent est « partagé » s'il a été créé par un autre établissement ou s'il est rattaché à un élève
 * d'un autre établissement. Contrôle fait hors RLS (lecture seule) : l'administrateur ne voit pas les autres écoles.
 */
async function sharedWithOtherSchool(parent: { id: string; schoolId: string | null }, sid: string) {
  if (parent.schoolId && parent.schoolId !== sid) return true;
  const [x] = await adminDb.select({ id: guardianships.id }).from(guardianships).innerJoin(students, eq(students.id, guardianships.studentId))
    .where(and(eq(guardianships.parentId, parent.id), sql`${students.schoolId} <> ${sid}`)).limit(1);
  return !!x;
}

/**
 * Les actions sensibles (mot de passe, téléphone, e-mail, activation) sur un parent partagé sont refusées :
 * elles donneraient à un établissement l'accès aux enfants inscrits ailleurs. Le parent utilise alors
 * « mot de passe oublié » (code reçu sur son propre téléphone) ou le super-administrateur intervient.
 */
async function manageableUser(req: Request, id: string, sensitive = false) {
  const [cur] = await db.select().from(users).where(eq(users.id, id));
  if (!cur || cur.role === 'SUPER_ADMIN') throw notFound();
  if (me(req).role === 'SUPER_ADMIN') return cur;
  const sid = schoolScope(req);
  if (sensitive && cur.role === 'PARENT' && await sharedWithOtherSchool(cur, sid))
    throw forbidden('Ce parent est aussi suivi par un autre établissement : il doit réinitialiser lui-même son mot de passe (« Mot de passe oublié »), ou le super-administrateur intervient.');
  if (cur.schoolId === sid) return cur;
  if (cur.role === 'PARENT') {
    const [link] = await db.select({ id: guardianships.id }).from(guardianships).innerJoin(students, eq(students.id, guardianships.studentId))
      .where(and(eq(guardianships.parentId, cur.id), eq(students.schoolId, sid))).limit(1);
    if (link) return cur;
  }
  throw forbidden('Ce compte ne relève pas de votre établissement');
}

peopleRouter.patch('/users/:id', requireRole(...ADMINS), async (req, res) => {
  const id = parse(zId, req.params.id);
  const touchesIdentity = ['phone', 'email', 'isActive'].some((k) => req.body?.[k] !== undefined);
  const cur = await manageableUser(req, id, touchesIdentity);
  if (cur.id === me(req).id && req.body?.isActive === false) throw badRequest('Vous ne pouvez pas désactiver votre propre compte');
  const body = parse(zUser.omit({ role: true }).partial().extend({ isActive: z.boolean().optional() }), req.body);
  const [u] = await db.update(users).set(body).where(eq(users.id, id)).returning();
  if (body.isActive === false || (body.phone !== undefined && body.phone !== cur.phone) || (body.email !== undefined && body.email !== cur.email)) await revokeAllSessions(id, db);
  await audit(req, { action: 'UPDATE', entity: 'user', entityId: id, before: userOut(cur), after: userOut(u) });
  res.json(userOut(u));
});

peopleRouter.post('/users/:id/reset-password', requireRole(...ADMINS), async (req, res) => {
  const id = parse(zId, req.params.id);
  const cur = await manageableUser(req, id, true);
  const password = tempPassword();
  await db.update(users).set({ passwordHash: await hashPassword(password), mustChangePassword: true, failedLogins: 0, lockedUntil: null }).where(eq(users.id, id));
  await revokeAllSessions(id, db);
  if (cur.phone && req.body?.sendSms) await sendSms(cur.phone, `Kalanje : votre nouveau mot de passe provisoire est ${password}`).catch(() => undefined);
  await audit(req, { action: 'PASSWORD_RESET_BY_ADMIN', entity: 'user', entityId: id });
  res.json({ temporaryPassword: password });
});

/** Recherche d'un parent existant par téléphone/e-mail (toutes écoles) pour rattacher une fratrie multi-établissements. */
peopleRouter.get('/parents/lookup', requireRole(...ADMINS), async (req, res) => {
  const q = String(req.query.q ?? '').trim().toLowerCase().replace(/\s/g, '');
  if (q.length < 6) return res.json(null);
  const [u] = await db.select().from(users).where(and(eq(users.role, 'PARENT'), or(eq(users.phone, q), eq(users.email, q))));
  if (!u) return res.json(null);
  const sid = schoolScope(req);
  const shared = await sharedWithOtherSchool(u, sid);
  const mask = (v: string | null) => (v ? v.replace(/^(.{3}).*(.{2})$/, (_, a, b) => `${a}${'•'.repeat(Math.max(3, v.length - 5))}${b}`) : null);
  // Compte d'un autre établissement : identité masquée, rattachement soumis au consentement du parent
  res.json({ id: u.id, firstName: u.firstName, lastName: shared ? `${u.lastName.charAt(0)}.` : u.lastName,
    phone: shared ? mask(u.phone) : u.phone, email: shared ? mask(u.email) : u.email, consentRequired: shared && !(await linkedToSchool(u.id, sid)) });
});

const linkedToSchool = async (parentId: string, sid: string) => !!(await adminDb.select({ id: guardianships.id }).from(guardianships)
  .innerJoin(students, eq(students.id, guardianships.studentId)).where(and(eq(guardianships.parentId, parentId), eq(students.schoolId, sid))).limit(1))[0];

/**
 * Consentement du parent : un code à 6 chiffres est envoyé sur SON téléphone (ou e-mail). L'établissement
 * le lui demande, puis le saisit lors du rattachement. Valable 15 minutes, 5 essais.
 */
peopleRouter.post('/parents/:id/consent', requireRole(...ADMINS), async (req, res) => {
  const sid = schoolScope(req);
  const [p] = await db.select().from(users).where(and(eq(users.id, parse(zId, req.params.id)), eq(users.role, 'PARENT')));
  if (!p || (!p.phone && !p.email)) throw notFound('Compte parent introuvable ou sans contact');
  const code = String(crypto.randomInt(100000, 1000000));
  await db.insert(parentLinkConsents).values({ schoolId: sid, parentId: p.id, requestedBy: me(req).id, codeHash: sha256(`${p.id}:${code}`), expiresAt: new Date(Date.now() + 15 * 60_000) });
  const [school] = await db.select({ name: schools.name }).from(schools).where(eq(schools.id, sid));
  const msg = `${school?.name ?? 'Un établissement'} souhaite rattacher un élève à votre compte parent. Code d'accord : ${code}. Ne le communiquez que si vous êtes d'accord.`;
  if (p.phone) await sendSms(p.phone, msg).catch(() => undefined);
  else if (p.email) await sendEmail(p.email, 'Rattachement d’un élève à votre compte', msg).catch(() => undefined);
  await audit(req, { action: 'PARENT_CONSENT_REQUESTED', entity: 'user', entityId: p.id });
  res.json({ sentTo: p.phone ? 'sms' : 'email', expiresInMinutes: 15, ...(config.isTest ? { devCode: code } : {}) });
});

async function checkConsent(parentId: string, sid: string, code: string | undefined) {
  if (!code) throw new HttpError(428, 'Ce parent est suivi par un autre établissement : demandez-lui le code d’accord reçu par SMS.', { code: 'PARENT_CONSENT_REQUIRED', parentId });
  const [c] = await db.select().from(parentLinkConsents)
    .where(and(eq(parentLinkConsents.parentId, parentId), eq(parentLinkConsents.schoolId, sid), isNull(parentLinkConsents.usedAt), gt(parentLinkConsents.expiresAt, new Date())))
    .orderBy(desc(parentLinkConsents.createdAt)).limit(1);
  if (!c || c.attempts >= 5) throw badRequest('Code d’accord expiré : demandez-en un nouveau');
  const ok = crypto.timingSafeEqual(Buffer.from(c.codeHash), Buffer.from(sha256(`${parentId}:${code}`)));
  await db.update(parentLinkConsents).set(ok ? { usedAt: new Date() } : { attempts: c.attempts + 1 }).where(eq(parentLinkConsents.id, c.id));
  if (!ok) throw badRequest('Code d’accord incorrect');
}

// ─── Élèves ─────────────────────────────────────────────────────
const zStudent = z.object({
  matricule: z.string().min(1), firstName: z.string().min(1), lastName: z.string().min(1),
  gender: z.enum(['M', 'F']).optional().nullable(), birthDate: zDate.optional().nullable(), classId: zId.optional().nullable(),
});
const zRel = z.enum(['PERE', 'MERE', 'TUTEUR', 'AUTRE']);

peopleRouter.get('/students', requireRole(...STAFF), async (req, res) => {
  const u = me(req);
  const sid = schoolScope(req);
  const { classId, q, status } = req.query as Record<string, string | undefined>;
  const conds: SQL[] = [eq(students.schoolId, sid), eq(students.status, (status as 'ACTIVE') ?? 'ACTIVE')];
  if (classId) conds.push(eq(students.classId, classId));
  if (u.role === 'TEACHER') {
    const ids = await teacherClassIds(u.id);
    if (!ids.length) return res.json([]);
    conds.push(inArray(students.classId, ids));
  }
  if (q) conds.push(or(ilike(students.lastName, `%${q}%`), ilike(students.firstName, `%${q}%`), ilike(students.matricule, `%${q}%`))!);
  const rows = await db.select({
    s: students, className: classes.name,
    guardians: sql<number>`(select count(*)::int from guardianships g where g.student_id = "students"."id" and g.is_active)`,
  }).from(students).leftJoin(classes, eq(classes.id, students.classId)).where(and(...conds))
    .orderBy(asc(students.lastName), asc(students.firstName)).limit(1000);
  res.json(rows.map((r) => ({ ...r.s, className: r.className, guardianCount: r.guardians })));
});

peopleRouter.post('/students', requireRole(...ADMINS), async (req, res) => {
  const sid = schoolScope(req);
  const body = parse(zStudent.extend({
    guardian: z.object({ parentId: zId.optional(), firstName: z.string().optional(), lastName: z.string().optional(),
      phone: zPhone.optional(), email: z.string().email().optional(), relationship: zRel.default('TUTEUR'), consentCode: z.string().regex(/^\d{6}$/).optional() }).optional(),
  }), req.body);
  if (body.classId) await assertClassAccess(me(req), body.classId);
  const { guardian, ...data } = body;
  const [st] = await db.insert(students).values({ ...data, schoolId: sid }).returning();
  let temporaryPassword: string | undefined;
  if (guardian) temporaryPassword = (await linkGuardian(st.id, sid, guardian)).temporaryPassword;
  await audit(req, { action: 'CREATE', entity: 'student', entityId: st.id, after: st });
  res.status(201).json({ ...st, temporaryPassword });
});

/** Rattache un tuteur : compte existant (id ou téléphone/e-mail déjà connus) ou nouveau compte. */
async function linkGuardian(studentId: string, schoolId: string, g: {
  parentId?: string; firstName?: string; lastName?: string; phone?: string; email?: string; relationship: z.infer<typeof zRel>; isPrimary?: boolean; consentCode?: string;
}) {
  let parentId = g.parentId;
  let temporaryPassword: string | undefined;
  if (!parentId && (g.phone || g.email)) {
    const [ex] = await db.select().from(users).where(or(...[g.phone ? eq(users.phone, g.phone) : null, g.email ? eq(users.email, g.email.toLowerCase()) : null].filter(Boolean) as SQL[]));
    if (ex && ex.role !== 'PARENT') throw conflict('Ce contact appartient à un compte non-parent');
    if (ex) parentId = ex.id;
  }
  if (!parentId) {
    if (!g.firstName || !g.lastName) throw badRequest('Nom et prénom du parent requis');
    const r = await createAccount({ role: 'PARENT', firstName: g.firstName, lastName: g.lastName, phone: g.phone ?? null, email: g.email ?? null }, schoolId);
    parentId = r.user.id;
    temporaryPassword = r.temporaryPassword;
  } else {
    const [p] = await db.select().from(users).where(eq(users.id, parentId));
    if (!p || p.role !== 'PARENT') throw badRequest('Compte parent introuvable');
    // Compte d'un autre établissement : le parent doit avoir donné son accord (code reçu sur son téléphone)
    if (p.schoolId !== schoolId && !(await linkedToSchool(p.id, schoolId))) await checkConsent(p.id, schoolId, g.consentCode);
  }
  const [existing] = await db.select().from(guardianships).where(and(eq(guardianships.parentId, parentId), eq(guardianships.studentId, studentId)));
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(guardianships).where(and(eq(guardianships.studentId, studentId), eq(guardianships.isActive, true)));
  const isPrimary = g.isPrimary ?? n === 0;
  const [link] = existing
    ? await db.update(guardianships).set({ isActive: true, relationship: g.relationship, isPrimary }).where(eq(guardianships.id, existing.id)).returning()
    : await db.insert(guardianships).values({ parentId, studentId, relationship: g.relationship, isPrimary }).returning();
  return { link, temporaryPassword };
}

peopleRouter.get('/students/:id', requireRole(...STAFF), async (req, res) => {
  const st = await assertStudentAccess(me(req), parse(zId, req.params.id));
  const [cls] = st.classId ? await db.select().from(classes).where(eq(classes.id, st.classId)) : [];
  const gs = await db.select({ g: guardianships, u: users }).from(guardianships).innerJoin(users, eq(users.id, guardianships.parentId))
    .where(eq(guardianships.studentId, st.id)).orderBy(asc(users.lastName));
  res.json({
    ...st, className: cls?.name ?? null,
    guardians: gs.map(({ g, u }) => ({ guardianshipId: g.id, relationship: g.relationship, isPrimary: g.isPrimary, isActive: g.isActive,
      parent: { id: u.id, firstName: u.firstName, lastName: u.lastName, phone: me(req).role === 'TEACHER' ? null : u.phone, email: u.email, lastLoginAt: u.lastLoginAt } })),
  });
});

peopleRouter.patch('/students/:id', requireRole(...ADMINS), async (req, res) => {
  const cur = await assertStudentAccess(me(req), parse(zId, req.params.id));
  const body = parse(zStudent.partial().extend({ status: z.enum(['ACTIVE', 'ARCHIVED']).optional() }), req.body);
  if (body.classId) await assertClassAccess(me(req), body.classId);
  const [st] = await db.update(students).set(body).where(eq(students.id, cur.id)).returning();
  await audit(req, { action: 'UPDATE', entity: 'student', entityId: st.id, before: cur, after: st });
  res.json(st);
});

peopleRouter.post('/students/:id/guardians', requireRole(...ADMINS), async (req, res) => {
  const st = await assertStudentAccess(me(req), parse(zId, req.params.id));
  const body = parse(z.object({
    parentId: zId.optional(), firstName: z.string().optional(), lastName: z.string().optional(),
    phone: zPhone.optional(), email: z.string().email().optional(), relationship: zRel.default('TUTEUR'), isPrimary: z.boolean().optional(),
    consentCode: z.string().regex(/^\d{6}$/).optional(),
  }), req.body);
  const r = await linkGuardian(st.id, st.schoolId, body);
  await audit(req, { action: 'LINK_GUARDIAN', entity: 'guardianship', entityId: r.link.id, after: r.link });
  res.status(201).json(r);
});

peopleRouter.patch('/guardianships/:id', requireRole(...ADMINS), async (req, res) => {
  const id = parse(zId, req.params.id);
  const [g] = await db.select().from(guardianships).where(eq(guardianships.id, id));
  if (!g) throw notFound();
  await assertStudentAccess(me(req), g.studentId);
  const body = parse(z.object({ isActive: z.boolean(), isPrimary: z.boolean(), relationship: zRel }).partial(), req.body);
  const [ng] = await db.update(guardianships).set(body).where(eq(guardianships.id, id)).returning();
  await audit(req, { action: 'UPDATE', entity: 'guardianship', entityId: id, before: g, after: ng });
  res.json(ng);
});

/**
 * Import CSV des élèves. Colonnes : matricule;nom;prenom;sexe;date_naissance;classe;parent_nom;parent_prenom;parent_telephone;lien
 * Les parents existants (même téléphone) sont réutilisés : les fratries sont rattachées automatiquement.
 */
peopleRouter.post('/students/import', requireRole(...ADMINS), async (req, res) => {
  const sid = schoolScope(req);
  const { csv, dryRun } = parse(z.object({ csv: z.string().min(10), dryRun: z.boolean().default(false) }), req.body);
  const rows = parseCsv(csv);
  const [year] = await db.select().from(academicYears).where(and(eq(academicYears.schoolId, sid), eq(academicYears.isCurrent, true)));
  if (!year) throw badRequest('Aucune année scolaire en cours');
  const cls = await db.select().from(classes).where(and(eq(classes.schoolId, sid), eq(classes.yearId, year.id)));
  const byName = new Map(cls.map((c) => [c.name.toLowerCase().replace(/\s/g, ''), c]));
  const report = { total: rows.length, created: 0, updated: 0, parentsCreated: 0, errors: [] as { line: number; error: string }[], credentials: [] as { phone: string; name: string; password: string }[] };
  const relMap: Record<string, 'PERE' | 'MERE' | 'TUTEUR' | 'AUTRE'> = { pere: 'PERE', 'père': 'PERE', mere: 'MERE', 'mère': 'MERE', tuteur: 'TUTEUR' };

  for (const [i, r] of rows.entries()) {
    const line = i + 2;
    try {
      if (!r.matricule || !r.nom || !r.prenom) throw new Error('matricule, nom et prenom obligatoires');
      const c = r.classe ? byName.get(r.classe.toLowerCase().replace(/\s/g, '')) : undefined;
      if (r.classe && !c) throw new Error(`classe inconnue « ${r.classe} »`);
      const birth = r.date_naissance ? toIsoDate(r.date_naissance) : null;
      if (dryRun) continue;
      const [ex] = await db.select().from(students).where(and(eq(students.schoolId, sid), eq(students.matricule, r.matricule)));
      const data = { firstName: r.prenom, lastName: r.nom.toUpperCase(), gender: r.sexe ? (r.sexe.toUpperCase().startsWith('F') ? 'F' : 'M') : null, birthDate: birth, classId: c?.id ?? null };
      const [st] = ex ? await db.update(students).set(data).where(eq(students.id, ex.id)).returning()
        : await db.insert(students).values({ ...data, matricule: r.matricule, schoolId: sid }).returning();
      ex ? report.updated++ : report.created++;
      const phone = r.parent_telephone?.replace(/\s/g, '');
      if (phone) {
        const g = await linkGuardian(st.id, sid, { firstName: r.parent_prenom || 'Parent', lastName: (r.parent_nom || st.lastName).toUpperCase(), phone,
          relationship: relMap[(r.lien ?? '').toLowerCase()] ?? 'TUTEUR' });
        if (g.temporaryPassword) { report.parentsCreated++; report.credentials.push({ phone, name: `${r.parent_prenom} ${r.parent_nom}`, password: g.temporaryPassword }); }
      }
    } catch (e) {
      report.errors.push({ line, error: (e as Error).message });
    }
  }
  await audit(req, { action: 'IMPORT', entity: 'student', after: { total: report.total, created: report.created, updated: report.updated, errors: report.errors.length } });
  res.json(report);
});

function toIsoDate(s: string) {
  const m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  throw new Error(`date invalide « ${s} »`);
}

/** Passage de classe / changement de classe en lot. */
peopleRouter.post('/students/promote', requireRole(...ADMINS), async (req, res) => {
  const body = parse(z.object({ studentIds: z.array(zId).min(1), toClassId: zId.nullable(), archive: z.boolean().default(false) }), req.body);
  const sid = schoolScope(req);
  if (body.toClassId) await assertClassAccess(me(req), body.toClassId);
  const updated = await db.update(students).set(body.archive ? { status: 'ARCHIVED', classId: null } : { classId: body.toClassId })
    .where(and(inArray(students.id, body.studentIds), eq(students.schoolId, sid))).returning({ id: students.id });
  await audit(req, { action: body.archive ? 'ARCHIVE' : 'PROMOTE', entity: 'student', after: body });
  res.json({ updated: updated.length });
});

