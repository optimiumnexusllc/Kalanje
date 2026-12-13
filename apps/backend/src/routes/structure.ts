import { Router } from 'express';
import { z } from 'zod';
import { and, asc, count, desc, eq, inArray, sql } from 'drizzle-orm';
import { db, schema } from '../db/index.js';
import { parse, zDate, zId } from '../lib/validate.js';
import { badRequest, notFound } from '../lib/errors.js';
import { ADMINS, STAFF, me, requireRole } from '../middleware/auth.js';
import { assertClassAccess, assertSameSchool, schoolScope, teacherClassIds } from '../lib/access.js';
import { audit } from '../lib/audit.js';
import { provisionSchool } from '../lib/provision.js';
import { TEMPLATES } from '../lib/tenantTemplates.js';

const { schools, academicYears, periods, classes, subjects, classSubjects, users, students } = schema;
export const structureRouter = Router();

// ─── Établissements (super-admin) ───────────────────────────────
const zSchool = z.object({
  name: z.string().min(2), code: z.string().min(2).max(20).transform((s) => s.toUpperCase()),
  city: z.string().optional(), address: z.string().optional(), phone: z.string().optional(),
  email: z.string().email().optional().or(z.literal('')), motto: z.string().optional(),
});
const zHm = z.string().regex(/^\d{2}:\d{2}$/);
export const zStudentSpace = z.object({
  audience: z.enum(['ELEVE', 'ETUDIANT', 'APPRENANT']),
  features: z.partialRecord(z.enum(['courses', 'exercises', 'selfAssessment', 'grades', 'timetable', 'homework', 'attendance', 'announcements', 'leaderboard', 'reportCard']), z.boolean()),
  levels: z.array(z.string().max(40)).max(40),
  usernameFormat: z.enum(['MATRICULE', 'PRENOM_NOM']),
  quizDefaults: z.object({
    maxAttempts: z.number().int().min(0).max(20), timeLimitMin: z.number().int().min(0).max(300),
    showCorrection: z.enum(['IMMEDIATE', 'AFTER_LAST_ATTEMPT', 'AFTER_CLOSE', 'NEVER']), scoring: z.enum(['BEST', 'LAST', 'AVERAGE']),
    passPercent: z.number().int().min(0).max(100), shuffleQuestions: z.boolean(),
  }).partial(),
  selfScale: z.tuple([z.string().max(40), z.string().max(40), z.string().max(40), z.string().max(40)]),
  shareWithParents: z.boolean(),
  accessHours: z.object({ from: zHm, to: zHm }).nullable(),
  welcomeMessage: z.string().max(500),
}).partial();
const zSettings = z.object({
  showRank: z.boolean(), gradeScale: z.number().int().min(10).max(100), periodLabel: z.string().max(30), currency: z.string().max(10),
  periodType: z.enum(['TRIMESTRE', 'SEMESTRE']), languages: z.array(z.enum(['fr', 'ar', 'bm', 'en'])).max(4),
  primaryColor: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  labels: z.object({ student: z.string(), students: z.string(), class: z.string(), classes: z.string(), teacher: z.string() }),
  modules: z.partialRecord(z.enum(['grades', 'homework', 'timetable', 'attendance', 'fees', 'messaging', 'announcements', 'onlinePayments', 'studentSpace']), z.boolean()),
  nameAr: z.string().max(160),
  reportCardLanguage: z.enum(['fr', 'ar', 'bilingue']),
  studentSpace: zStudentSpace,
}).partial();
const SCHOOL_TYPES = ['PRESCOLAIRE', 'FONDAMENTAL', 'LYCEE', 'FRANCO_ARABE', 'CENTRE_FORMATION', 'SUPERIEUR', 'COMPLEXE'] as const;

/** Types d'établissements disponibles et leurs paramètres par défaut. */
structureRouter.get('/school-types', (_req, res) => {
  res.json(Object.entries(TEMPLATES).map(([value, t]) => ({ value, label: t.label, levels: t.levels, gradeScale: t.settings.gradeScale, periodType: t.settings.periodType, subjects: t.subjects.length })));
});

structureRouter.get('/schools', requireRole('SUPER_ADMIN'), async (_req, res) => {
  const rows = await db.select({
    school: schools,
    students: sql<number>`(select count(*)::int from students s where s.school_id = "schools"."id" and s.status = 'ACTIVE')`,
  }).from(schools).orderBy(asc(schools.name));
  res.json(rows.map((r) => ({ ...r.school, studentCount: r.students })));
});

structureRouter.post('/schools', requireRole('SUPER_ADMIN'), async (req, res) => {
  const body = parse(zSchool.extend({
    type: z.enum(SCHOOL_TYPES), slug: z.string().regex(/^[a-z0-9-]{3,40}$/, 'Identifiant : minuscules, chiffres et tirets').optional(),
    primaryColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  }), req.body);
  const r = await provisionSchool(db, { ...body, email: body.email || undefined });
  await audit(req, { action: 'CREATE', entity: 'school', entityId: r.school.id, after: { name: r.school.name, type: r.school.type }, schoolId: r.school.id });
  res.status(201).json({ ...r.school, levels: r.levels });
});

structureRouter.get('/schools/current', requireRole(...STAFF), async (req, res) => {
  const [s] = await db.select().from(schools).where(eq(schools.id, schoolScope(req)));
  if (!s) throw notFound();
  res.json(s);
});

structureRouter.patch('/schools/:id', requireRole(...ADMINS), async (req, res) => {
  const id = parse(zId, req.params.id);
  assertSameSchool(me(req), id);
  const body = parse(zSchool.partial().extend({ settings: zSettings.optional(), isActive: z.boolean().optional() }), req.body);
  const [cur] = await db.select().from(schools).where(eq(schools.id, id));
  if (!cur) throw notFound();
  if (body.isActive !== undefined && me(req).role !== 'SUPER_ADMIN') delete body.isActive;
  const [s] = await db.update(schools).set({ ...body, settings: body.settings ? { ...cur.settings, ...body.settings } : cur.settings })
    .where(eq(schools.id, id)).returning();
  await audit(req, { action: 'UPDATE', entity: 'school', entityId: id, before: cur, after: s, schoolId: id });
  res.json(s);
});

// ─── Années scolaires & périodes ────────────────────────────────
structureRouter.get('/years', requireRole(...STAFF), async (req, res) => {
  const sid = schoolScope(req);
  const years = await db.select().from(academicYears).where(eq(academicYears.schoolId, sid)).orderBy(desc(academicYears.startDate));
  const ps = years.length ? await db.select().from(periods).where(inArray(periods.yearId, years.map((y) => y.id))).orderBy(asc(periods.position)) : [];
  res.json(years.map((y) => ({ ...y, periods: ps.filter((p) => p.yearId === y.id) })));
});

structureRouter.post('/years', requireRole(...ADMINS), async (req, res) => {
  const sid = schoolScope(req);
  const body = parse(z.object({
    label: z.string().min(4), startDate: zDate, endDate: zDate, isCurrent: z.boolean().default(false),
    periods: z.array(z.object({ name: z.string(), startDate: zDate, endDate: zDate })).default([]),
  }), req.body);
  if (body.endDate <= body.startDate) throw badRequest('La date de fin doit suivre la date de début');
  const year = await db.transaction(async (tx) => {
    if (body.isCurrent) await tx.update(academicYears).set({ isCurrent: false }).where(eq(academicYears.schoolId, sid));
    const [y] = await tx.insert(academicYears).values({ schoolId: sid, label: body.label, startDate: body.startDate, endDate: body.endDate, isCurrent: body.isCurrent }).returning();
    if (body.periods.length) await tx.insert(periods).values(body.periods.map((p, i) => ({ ...p, schoolId: sid, yearId: y.id, position: i + 1 })));
    return y;
  });
  await audit(req, { action: 'CREATE', entity: 'academic_year', entityId: year.id, after: body });
  res.status(201).json(year);
});

structureRouter.patch('/years/:id', requireRole(...ADMINS), async (req, res) => {
  const sid = schoolScope(req);
  const id = parse(zId, req.params.id);
  const body = parse(z.object({ label: z.string(), startDate: zDate, endDate: zDate, isCurrent: z.boolean() }).partial(), req.body);
  const [y] = await db.transaction(async (tx) => {
    if (body.isCurrent) await tx.update(academicYears).set({ isCurrent: false }).where(eq(academicYears.schoolId, sid));
    return tx.update(academicYears).set(body).where(and(eq(academicYears.id, id), eq(academicYears.schoolId, sid))).returning();
  });
  if (!y) throw notFound();
  res.json(y);
});

structureRouter.post('/periods', requireRole(...ADMINS), async (req, res) => {
  const sid = schoolScope(req);
  const body = parse(z.object({ yearId: zId, name: z.string(), startDate: zDate, endDate: zDate }), req.body);
  const [y] = await db.select().from(academicYears).where(and(eq(academicYears.id, body.yearId), eq(academicYears.schoolId, sid)));
  if (!y) throw notFound('Année introuvable');
  const [{ n }] = await db.select({ n: count() }).from(periods).where(eq(periods.yearId, y.id));
  const [p] = await db.insert(periods).values({ ...body, schoolId: sid, position: n + 1 }).returning();
  res.status(201).json(p);
});

structureRouter.patch('/periods/:id', requireRole(...ADMINS), async (req, res) => {
  const sid = schoolScope(req);
  const body = parse(z.object({ name: z.string(), startDate: zDate, endDate: zDate, isClosed: z.boolean() }).partial(), req.body);
  const [p] = await db.update(periods).set(body).where(and(eq(periods.id, parse(zId, req.params.id)), eq(periods.schoolId, sid))).returning();
  if (!p) throw notFound();
  await audit(req, { action: 'UPDATE', entity: 'period', entityId: p.id, after: body });
  res.json(p);
});

// ─── Matières ───────────────────────────────────────────────────
const zSubject = z.object({ name: z.string().min(2), nameAr: z.string().max(120).optional().nullable(), code: z.string().min(1).max(10).transform((s) => s.toUpperCase()), color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional() });

structureRouter.get('/subjects', requireRole(...STAFF), async (req, res) => {
  res.json(await db.select().from(subjects).where(eq(subjects.schoolId, schoolScope(req))).orderBy(asc(subjects.name)));
});
structureRouter.post('/subjects', requireRole(...ADMINS), async (req, res) => {
  const [s] = await db.insert(subjects).values({ ...parse(zSubject, req.body), schoolId: schoolScope(req) }).returning();
  res.status(201).json(s);
});
structureRouter.patch('/subjects/:id', requireRole(...ADMINS), async (req, res) => {
  const [s] = await db.update(subjects).set(parse(zSubject.partial(), req.body))
    .where(and(eq(subjects.id, parse(zId, req.params.id)), eq(subjects.schoolId, schoolScope(req)))).returning();
  if (!s) throw notFound();
  res.json(s);
});
structureRouter.delete('/subjects/:id', requireRole(...ADMINS), async (req, res) => {
  await db.delete(subjects).where(and(eq(subjects.id, parse(zId, req.params.id)), eq(subjects.schoolId, schoolScope(req))));
  res.status(204).end();
});

// ─── Classes ────────────────────────────────────────────────────
const zClass = z.object({ yearId: zId, name: z.string().min(1), level: z.string().min(1), room: z.string().optional().nullable(), mainTeacherId: zId.optional().nullable() });

structureRouter.get('/classes', requireRole(...STAFF), async (req, res) => {
  const u = me(req);
  const sid = schoolScope(req);
  const yearId = req.query.yearId as string | undefined;
  let yid = yearId;
  if (!yid) {
    const [cur] = await db.select().from(academicYears).where(and(eq(academicYears.schoolId, sid), eq(academicYears.isCurrent, true)));
    yid = cur?.id;
  }
  if (!yid) return res.json([]);
  const conds = [eq(classes.schoolId, sid), eq(classes.yearId, yid)];
  if (u.role === 'TEACHER') {
    const ids = await teacherClassIds(u.id);
    if (!ids.length) return res.json([]);
    conds.push(inArray(classes.id, ids));
  }
  const rows = await db.select({
    c: classes, tFirst: users.firstName, tLast: users.lastName,
    studentCount: sql<number>`(select count(*)::int from students s where s.class_id = "classes"."id" and s.status = 'ACTIVE')`,
  }).from(classes).leftJoin(users, eq(users.id, classes.mainTeacherId)).where(and(...conds)).orderBy(asc(classes.level), asc(classes.name));
  res.json(rows.map((r) => ({ ...r.c, studentCount: r.studentCount, mainTeacherName: r.tLast ? `${r.tFirst} ${r.tLast}` : null })));
});

structureRouter.post('/classes', requireRole(...ADMINS), async (req, res) => {
  const sid = schoolScope(req);
  const body = parse(zClass, req.body);
  const [y] = await db.select().from(academicYears).where(and(eq(academicYears.id, body.yearId), eq(academicYears.schoolId, sid)));
  if (!y) throw notFound('Année introuvable');
  const [c] = await db.insert(classes).values({ ...body, schoolId: sid }).returning();
  await audit(req, { action: 'CREATE', entity: 'class', entityId: c.id, after: c });
  res.status(201).json(c);
});

structureRouter.get('/classes/:id', requireRole(...STAFF), async (req, res) => {
  const cls = await assertClassAccess(me(req), parse(zId, req.params.id));
  const roster = await db.select().from(students).where(and(eq(students.classId, cls.id), eq(students.status, 'ACTIVE')))
    .orderBy(asc(students.lastName), asc(students.firstName));
  const subs = await classSubjectsOf(cls.id);
  res.json({ ...cls, students: roster, subjects: subs });
});

structureRouter.patch('/classes/:id', requireRole(...ADMINS), async (req, res) => {
  const id = parse(zId, req.params.id);
  await assertClassAccess(me(req), id);
  const [c] = await db.update(classes).set(parse(zClass.partial().omit({ yearId: true }), req.body)).where(eq(classes.id, id)).returning();
  res.json(c);
});

structureRouter.delete('/classes/:id', requireRole(...ADMINS), async (req, res) => {
  const id = parse(zId, req.params.id);
  await assertClassAccess(me(req), id);
  const [{ n }] = await db.select({ n: count() }).from(students).where(eq(students.classId, id));
  if (n > 0) throw badRequest('Impossible de supprimer une classe qui contient des élèves');
  await db.delete(classes).where(eq(classes.id, id));
  await audit(req, { action: 'DELETE', entity: 'class', entityId: id });
  res.status(204).end();
});

// ─── Matières d'une classe (coefficient + enseignant) ───────────
export async function classSubjectsOf(classId: string) {
  const rows = await db.select({ cs: classSubjects, s: subjects, tFirst: users.firstName, tLast: users.lastName })
    .from(classSubjects).innerJoin(subjects, eq(subjects.id, classSubjects.subjectId))
    .leftJoin(users, eq(users.id, classSubjects.teacherId)).where(eq(classSubjects.classId, classId)).orderBy(asc(subjects.name));
  return rows.map((r) => ({
    id: r.cs.id, classId: r.cs.classId, subjectId: r.s.id, subjectName: r.s.name, subjectCode: r.s.code, color: r.s.color,
    coefficient: r.cs.coefficient, teacherId: r.cs.teacherId, teacherName: r.tLast ? `${r.tFirst} ${r.tLast}` : null,
  }));
}

structureRouter.post('/classes/:id/subjects', requireRole(...ADMINS), async (req, res) => {
  const cls = await assertClassAccess(me(req), parse(zId, req.params.id));
  const body = parse(z.object({ subjectId: zId, coefficient: z.number().min(0.5).max(10).default(1), teacherId: zId.nullable().optional() }), req.body);
  const [cs] = await db.insert(classSubjects).values({ ...body, classId: cls.id }).returning();
  res.status(201).json(cs);
});

structureRouter.patch('/class-subjects/:id', requireRole(...ADMINS), async (req, res) => {
  const id = parse(zId, req.params.id);
  const [row] = await db.select().from(classSubjects).where(eq(classSubjects.id, id));
  if (!row) throw notFound();
  await assertClassAccess(me(req), row.classId);
  const body = parse(z.object({ coefficient: z.number().min(0.5).max(10), teacherId: zId.nullable() }).partial(), req.body);
  const [cs] = await db.update(classSubjects).set(body).where(eq(classSubjects.id, id)).returning();
  await audit(req, { action: 'UPDATE', entity: 'class_subject', entityId: id, before: row, after: cs });
  res.json(cs);
});

structureRouter.delete('/class-subjects/:id', requireRole(...ADMINS), async (req, res) => {
  const id = parse(zId, req.params.id);
  const [row] = await db.select().from(classSubjects).where(eq(classSubjects.id, id));
  if (!row) throw notFound();
  await assertClassAccess(me(req), row.classId);
  await db.delete(classSubjects).where(eq(classSubjects.id, id));
  res.status(204).end();
});

/** Enseignant : ses affectations (classe × matière) pour l'année en cours. */
structureRouter.get('/teaching', requireRole(...STAFF), async (req, res) => {
  const u = me(req);
  const sid = schoolScope(req);
  const [cur] = await db.select().from(academicYears).where(and(eq(academicYears.schoolId, sid), eq(academicYears.isCurrent, true)));
  if (!cur) return res.json([]);
  const rows = await db.select({ cs: classSubjects, s: subjects, c: classes }).from(classSubjects)
    .innerJoin(subjects, eq(subjects.id, classSubjects.subjectId)).innerJoin(classes, eq(classes.id, classSubjects.classId))
    .where(and(eq(classes.yearId, cur.id), eq(classes.schoolId, sid), ...(u.role === 'TEACHER' ? [eq(classSubjects.teacherId, u.id)] : [])))
    .orderBy(asc(classes.name), asc(subjects.name));
  res.json(rows.map((r) => ({
    id: r.cs.id, classId: r.c.id, className: r.c.name, level: r.c.level, subjectId: r.s.id, subjectName: r.s.name,
    color: r.s.color, coefficient: r.cs.coefficient, teacherId: r.cs.teacherId,
  })));
});
