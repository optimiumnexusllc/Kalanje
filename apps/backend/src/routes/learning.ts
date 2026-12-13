import { Router, type Request } from 'express';
import { z } from 'zod';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { db, schema } from '../db/index.js';
import { parse, zId } from '../lib/validate.js';
import { badRequest, forbidden, notFound } from '../lib/errors.js';
import { ADMINS, STAFF, me, requireRole } from '../middleware/auth.js';
import { assertClassAccess, assertClassSubjectWrite, assertStudentAccess, schoolScope, teacherClassIds } from '../lib/access.js';
import { audit } from '../lib/audit.js';
import { hashPassword, tempPassword } from '../lib/tokens.js';
import { revokeAllSessions } from './auth.js';
import { makeUsername, retainedScore, spaceSettings } from '../lib/learning.js';
import { notify } from '../lib/notify.js';

const { courses, courseLessons, quizzes, quizQuestions, quizAttempts, classSubjects, classes, subjects, students, users, schools, assessments, grades, periods } = schema;
export const learningRouter = Router();
learningRouter.use('/learning', requireRole(...STAFF));

const zMarkdown = z.string().max(60_000);
const zVideo = z.string().url().max(500).refine((u) => /^https:\/\//.test(u), 'Lien HTTPS attendu').nullable().optional();

async function schoolSpace(sid: string) {
  const [s] = await db.select({ settings: schools.settings }).from(schools).where(eq(schools.id, sid));
  return spaceSettings(s.settings);
}

/** Matières de classe accessibles (enseignant : les siennes ; administration : toutes). */
async function myClassSubjects(sid: string, userId: string, role: string, classId?: string) {
  const rows = await db.select({ cs: classSubjects, c: classes, s: subjects }).from(classSubjects)
    .innerJoin(classes, eq(classes.id, classSubjects.classId)).innerJoin(subjects, eq(subjects.id, classSubjects.subjectId))
    .where(and(eq(classes.schoolId, sid), classId ? eq(classes.id, classId) : undefined, role === 'TEACHER' ? eq(classSubjects.teacherId, userId) : undefined))
    .orderBy(asc(classes.name), asc(subjects.name));
  return rows.map((r) => ({ id: r.cs.id, classId: r.c.id, className: r.c.name, level: r.c.level, subjectName: r.s.name, subjectNameAr: r.s.nameAr, subjectCode: r.s.code, color: r.s.color }));
}

learningRouter.get('/learning/class-subjects', async (req, res) => {
  const u = me(req);
  res.json(await myClassSubjects(schoolScope(req), u.id, u.role, typeof req.query.classId === 'string' ? req.query.classId : undefined));
});

/** Tableau de bord pédagogique : contenus publiés, élèves actifs, réussite moyenne. */
learningRouter.get('/learning/overview', async (req, res) => {
  const sid = schoolScope(req);
  const u = me(req);
  const cs = await myClassSubjects(sid, u.id, u.role);
  const ids = cs.map((c) => c.id);
  if (!ids.length) return res.json({ courses: 0, lessons: 0, quizzes: 0, attempts: 0, avgPercent: null, activeStudents: 0, accounts: 0, space: await schoolSpace(sid) });
  const [k] = (await db.execute(sql`
    SELECT (SELECT count(*)::int FROM courses WHERE class_subject_id = ANY(${`{${ids.join(',')}}`}::uuid[])) AS courses,
           (SELECT count(*)::int FROM course_lessons l JOIN courses c ON c.id = l.course_id WHERE c.class_subject_id = ANY(${`{${ids.join(',')}}`}::uuid[])) AS lessons,
           (SELECT count(*)::int FROM quizzes WHERE class_subject_id = ANY(${`{${ids.join(',')}}`}::uuid[])) AS quizzes,
           (SELECT count(*)::int FROM quiz_attempts a JOIN quizzes q ON q.id = a.quiz_id WHERE a.submitted_at IS NOT NULL AND q.class_subject_id = ANY(${`{${ids.join(',')}}`}::uuid[])) AS attempts,
           (SELECT round(avg(a.score / nullif(a.max_score, 0) * 100))::int FROM quiz_attempts a JOIN quizzes q ON q.id = a.quiz_id WHERE a.submitted_at IS NOT NULL AND q.class_subject_id = ANY(${`{${ids.join(',')}}`}::uuid[])) AS "avgPercent",
           (SELECT count(DISTINCT a.student_id)::int FROM quiz_attempts a WHERE a.school_id = ${sid} AND a.started_at > now() - interval '7 days') AS "activeStudents",
           (SELECT count(*)::int FROM users WHERE school_id = ${sid} AND role = 'STUDENT' AND is_active) AS accounts`)).rows;
  res.json({ ...k, space: await schoolSpace(sid) });
});

// ═══ Cours et leçons ═══
learningRouter.get('/learning/courses', async (req, res) => {
  const sid = schoolScope(req);
  const u = me(req);
  const q = parse(z.object({ classSubjectId: zId.optional(), classId: zId.optional() }), req.query);
  const cs = (await myClassSubjects(sid, u.id, u.role, q.classId)).filter((c) => !q.classSubjectId || c.id === q.classSubjectId);
  if (!cs.length) return res.json([]);
  const rows = await db.select().from(courses).where(inArray(courses.classSubjectId, cs.map((c) => c.id))).orderBy(asc(courses.position), asc(courses.createdAt));
  const ls = rows.length ? await db.select({ courseId: courseLessons.courseId, n: sql<number>`count(*)::int` }).from(courseLessons).where(inArray(courseLessons.courseId, rows.map((r) => r.id))).groupBy(courseLessons.courseId) : [];
  const done = rows.length ? (await db.execute(sql`SELECT l.course_id, count(DISTINCT p.student_id)::int AS n FROM lesson_progress p JOIN course_lessons l ON l.id = p.lesson_id
    WHERE l.course_id = ANY(${`{${rows.map((r) => r.id).join(',')}}`}::uuid[]) GROUP BY l.course_id`)).rows : [];
  res.json(rows.map((r) => ({ ...r, lessons: ls.find((x) => x.courseId === r.id)?.n ?? 0, learners: Number(done.find((x) => x.course_id === r.id)?.n ?? 0),
    ...cs.find((c) => c.id === r.classSubjectId) && { className: cs.find((c) => c.id === r.classSubjectId)!.className, subjectName: cs.find((c) => c.id === r.classSubjectId)!.subjectName, subjectColor: cs.find((c) => c.id === r.classSubjectId)!.color } })));
});

const zCourse = z.object({
  classSubjectId: zId, title: z.string().min(2).max(160), description: z.string().max(2000).default(''), color: z.string().regex(/^#[0-9a-f]{6}$/i).nullable().optional(),
  status: z.enum(['DRAFT', 'PUBLISHED', 'ARCHIVED']).default('DRAFT'), publishAt: z.coerce.date().nullable().optional(), position: z.number().int().min(0).max(999).default(0),
});
learningRouter.post('/learning/courses', async (req, res) => {
  const b = parse(zCourse, req.body);
  await assertClassSubjectWrite(me(req), b.classSubjectId);
  const [c] = await db.insert(courses).values({ ...b, createdBy: me(req).id }).returning();
  await audit(req, { action: 'CREATE', entity: 'course', entityId: c.id, after: { title: c.title, status: c.status } });
  res.status(201).json(c);
});

async function ownCourse(req: Request, id: string) {
  const [c] = await db.select().from(courses).where(eq(courses.id, id));
  if (!c) throw notFound('Cours introuvable');
  await assertClassSubjectWrite(me(req), c.classSubjectId);
  return c;
}
learningRouter.get('/learning/courses/:id', async (req, res) => {
  const c = await ownCourse(req, parse(zId, req.params.id));
  const ls = await db.select().from(courseLessons).where(eq(courseLessons.courseId, c.id)).orderBy(asc(courseLessons.position), asc(courseLessons.createdAt));
  const qs = await db.select({ id: quizzes.id, title: quizzes.title, status: quizzes.status, kind: quizzes.kind, lessonId: quizzes.lessonId }).from(quizzes).where(eq(quizzes.courseId, c.id));
  res.json({ ...c, lessons: ls, quizzes: qs });
});
learningRouter.patch('/learning/courses/:id', async (req, res) => {
  const c = await ownCourse(req, parse(zId, req.params.id));
  const b = parse(zCourse.omit({ classSubjectId: true }).partial(), req.body);
  const [u] = await db.update(courses).set({ ...b, updatedAt: new Date() }).where(eq(courses.id, c.id)).returning();
  // Publication : les élèves de la classe sont prévenus (et leurs parents si l'établissement partage la progression)
  if (b.status === 'PUBLISHED' && c.status !== 'PUBLISHED') await announceToClass(c.classSubjectId, `Nouveau cours : ${u.title}`, 'Disponible dans l’espace élève.');
  await audit(req, { action: 'UPDATE', entity: 'course', entityId: c.id, after: b });
  res.json(u);
});
learningRouter.delete('/learning/courses/:id', async (req, res) => {
  const c = await ownCourse(req, parse(zId, req.params.id));
  await db.delete(courses).where(eq(courses.id, c.id));
  await audit(req, { action: 'DELETE', entity: 'course', entityId: c.id, before: { title: c.title } });
  res.status(204).end();
});

const zLesson = z.object({ title: z.string().min(1).max(160), content: zMarkdown.default(''), videoUrl: zVideo, durationMin: z.number().int().min(1).max(600).nullable().optional(),
  position: z.number().int().min(0).max(999).default(0), published: z.boolean().default(true) });
learningRouter.post('/learning/courses/:id/lessons', async (req, res) => {
  const c = await ownCourse(req, parse(zId, req.params.id));
  const b = parse(zLesson, req.body);
  const [l] = await db.insert(courseLessons).values({ ...b, courseId: c.id }).returning();
  res.status(201).json(l);
});
async function ownLesson(req: Request, id: string) {
  const [l] = await db.select().from(courseLessons).where(eq(courseLessons.id, id));
  if (!l) throw notFound('Leçon introuvable');
  await ownCourse(req, l.courseId);
  return l;
}
learningRouter.patch('/learning/lessons/:id', async (req, res) => {
  const l = await ownLesson(req, parse(zId, req.params.id));
  const b = parse(zLesson.partial(), req.body);
  const [u] = await db.update(courseLessons).set({ ...b, updatedAt: new Date() }).where(eq(courseLessons.id, l.id)).returning();
  res.json(u);
});
learningRouter.delete('/learning/lessons/:id', async (req, res) => {
  const l = await ownLesson(req, parse(zId, req.params.id));
  await db.delete(courseLessons).where(eq(courseLessons.id, l.id));
  res.status(204).end();
});

// ═══ Exercices et quiz ═══
const zQuizSettings = z.object({
  maxAttempts: z.number().int().min(0).max(20), timeLimitMin: z.number().int().min(0).max(300), shuffleQuestions: z.boolean(),
  showCorrection: z.enum(['IMMEDIATE', 'AFTER_LAST_ATTEMPT', 'AFTER_CLOSE', 'NEVER']), scoring: z.enum(['BEST', 'LAST', 'AVERAGE']),
  passPercent: z.number().int().min(0).max(100), opensAt: z.string().datetime({ offset: true }).nullable(), closesAt: z.string().datetime({ offset: true }).nullable(),
}).partial();
const zQuiz = z.object({
  classSubjectId: zId, courseId: zId.nullable().optional(), lessonId: zId.nullable().optional(), title: z.string().min(2).max(160), description: z.string().max(4000).default(''),
  kind: z.enum(['PRACTICE', 'ASSESSED', 'SELF_EVAL']).default('PRACTICE'), status: z.enum(['DRAFT', 'PUBLISHED', 'CLOSED']).default('DRAFT'), settings: zQuizSettings.default({}),
});
const zQuestion = z.discriminatedUnion('type', [
  z.object({ type: z.literal('SINGLE'), choices: z.array(z.string().min(1).max(500)).min(2).max(8), answer: z.number().int().min(0) }),
  z.object({ type: z.literal('MULTIPLE'), choices: z.array(z.string().min(1).max(500)).min(2).max(8), answer: z.array(z.number().int().min(0)).min(1) }),
  z.object({ type: z.literal('TRUE_FALSE'), answer: z.boolean() }),
  z.object({ type: z.literal('NUMERIC'), answer: z.object({ value: z.number(), tolerance: z.number().min(0).default(0) }) }),
  z.object({ type: z.literal('SHORT_TEXT'), answer: z.array(z.string().min(1).max(200)).min(1).max(10) }),
]).and(z.object({ id: zId.optional(), prompt: z.string().min(1).max(4000), points: z.number().min(0.25).max(100).default(1), explanation: z.string().max(4000).default(''), competency: z.string().max(120).nullable().optional() }));

async function checkLinks(classSubjectId: string, courseId?: string | null, lessonId?: string | null) {
  if (courseId) { const [c] = await db.select().from(courses).where(eq(courses.id, courseId)); if (!c || c.classSubjectId !== classSubjectId) throw badRequest('Cours d’une autre matière'); }
  if (lessonId) { const [l] = await db.select().from(courseLessons).where(eq(courseLessons.id, lessonId)); if (!l || (courseId && l.courseId !== courseId)) throw badRequest('Leçon d’un autre cours'); }
}

learningRouter.get('/learning/quizzes', async (req, res) => {
  const sid = schoolScope(req);
  const u = me(req);
  const q = parse(z.object({ classSubjectId: zId.optional(), classId: zId.optional() }), req.query);
  const cs = (await myClassSubjects(sid, u.id, u.role, q.classId)).filter((c) => !q.classSubjectId || c.id === q.classSubjectId);
  if (!cs.length) return res.json([]);
  const rows = await db.select().from(quizzes).where(inArray(quizzes.classSubjectId, cs.map((c) => c.id))).orderBy(desc(quizzes.createdAt));
  const ids = rows.map((r) => r.id);
  const qn = ids.length ? await db.select({ quizId: quizQuestions.quizId, n: sql<number>`count(*)::int`, pts: sql<number>`sum(points)::float` }).from(quizQuestions).where(inArray(quizQuestions.quizId, ids)).groupBy(quizQuestions.quizId) : [];
  const at = ids.length ? await db.select({ quizId: quizAttempts.quizId, n: sql<number>`count(DISTINCT student_id)::int`, avg: sql<number>`round(avg(score / nullif(max_score, 0) * 100))::int` }).from(quizAttempts)
    .where(and(inArray(quizAttempts.quizId, ids), sql`${quizAttempts.submittedAt} IS NOT NULL`)).groupBy(quizAttempts.quizId) : [];
  res.json(rows.map((r) => {
    const c = cs.find((x) => x.id === r.classSubjectId)!;
    return { ...r, className: c.className, subjectName: c.subjectName, subjectColor: c.color, questions: qn.find((x) => x.quizId === r.id)?.n ?? 0, points: qn.find((x) => x.quizId === r.id)?.pts ?? 0,
      participants: at.find((x) => x.quizId === r.id)?.n ?? 0, avgPercent: at.find((x) => x.quizId === r.id)?.avg ?? null };
  }));
});

learningRouter.post('/learning/quizzes', async (req, res) => {
  const b = parse(zQuiz, req.body);
  await assertClassSubjectWrite(me(req), b.classSubjectId);
  await checkLinks(b.classSubjectId, b.courseId, b.lessonId);
  const sid = schoolScope(req);
  const space = await schoolSpace(sid);
  const [q] = await db.insert(quizzes).values({ ...b, settings: { ...space.quizDefaults, ...b.settings }, createdBy: me(req).id }).returning();
  await audit(req, { action: 'CREATE', entity: 'quiz', entityId: q.id, after: { title: q.title } });
  res.status(201).json(q);
});

async function ownQuiz(req: Request, id: string) {
  const [q] = await db.select().from(quizzes).where(eq(quizzes.id, id));
  if (!q) throw notFound('Exercice introuvable');
  await assertClassSubjectWrite(me(req), q.classSubjectId);
  return q;
}
learningRouter.get('/learning/quizzes/:id', async (req, res) => {
  const q = await ownQuiz(req, parse(zId, req.params.id));
  const qs = await db.select().from(quizQuestions).where(eq(quizQuestions.quizId, q.id)).orderBy(asc(quizQuestions.position));
  res.json({ ...q, questions: qs });
});
learningRouter.patch('/learning/quizzes/:id', async (req, res) => {
  const q = await ownQuiz(req, parse(zId, req.params.id));
  const b = parse(zQuiz.omit({ classSubjectId: true }).partial(), req.body);
  await checkLinks(q.classSubjectId, b.courseId === undefined ? q.courseId : b.courseId, b.lessonId === undefined ? q.lessonId : b.lessonId);
  if (b.status === 'PUBLISHED') {
    const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(quizQuestions).where(eq(quizQuestions.quizId, q.id));
    if (!n) throw badRequest('Ajoutez au moins une question avant de publier');
  }
  const [u] = await db.update(quizzes).set({ ...b, settings: b.settings ? { ...q.settings, ...b.settings } : q.settings, updatedAt: new Date() }).where(eq(quizzes.id, q.id)).returning();
  if (b.status === 'PUBLISHED' && q.status === 'DRAFT') await announceToClass(q.classSubjectId, `Nouvel exercice : ${u.title}`, 'À faire dans l’espace élève.');
  await audit(req, { action: 'UPDATE', entity: 'quiz', entityId: q.id, after: b });
  res.json(u);
});
learningRouter.delete('/learning/quizzes/:id', async (req, res) => {
  const q = await ownQuiz(req, parse(zId, req.params.id));
  await db.delete(quizzes).where(eq(quizzes.id, q.id));
  await audit(req, { action: 'DELETE', entity: 'quiz', entityId: q.id, before: { title: q.title } });
  res.status(204).end();
});

/** Enregistre la liste complète des questions (ordre compris). Refusé si des élèves ont déjà répondu (sauf ajout). */
learningRouter.put('/learning/quizzes/:id/questions', async (req, res) => {
  const q = await ownQuiz(req, parse(zId, req.params.id));
  const list = parse(z.array(zQuestion).max(100), req.body);
  for (const x of list) {
    if ((x.type === 'SINGLE' && x.answer >= x.choices.length) || (x.type === 'MULTIPLE' && x.answer.some((i) => i >= x.choices.length))) throw badRequest(`Bonne réponse hors des choix : « ${x.prompt.slice(0, 40)} »`);
  }
  const existing = await db.select().from(quizQuestions).where(eq(quizQuestions.quizId, q.id));
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(quizAttempts).where(eq(quizAttempts.quizId, q.id));
  // Des tentatives existent : les questions existantes ne peuvent pas être supprimées (correction des copies)
  if (n > 0 && existing.some((e) => !list.some((x) => x.id === e.id))) throw badRequest('Des élèves ont déjà répondu : vous pouvez modifier ou ajouter des questions, pas en supprimer');
  const keep = new Set(list.filter((x) => x.id).map((x) => x.id));
  const del = existing.filter((e) => !keep.has(e.id)).map((e) => e.id);
  if (del.length) await db.delete(quizQuestions).where(inArray(quizQuestions.id, del));
  for (const [i, x] of list.entries()) {
    const v = { quizId: q.id, position: i, type: x.type, prompt: x.prompt, choices: 'choices' in x ? x.choices : x.type === 'TRUE_FALSE' ? ['Vrai', 'Faux'] : [], answer: x.answer as unknown, points: x.points, explanation: x.explanation, competency: x.competency ?? null };
    if (x.id && existing.some((e) => e.id === x.id)) await db.update(quizQuestions).set(v).where(eq(quizQuestions.id, x.id));
    else await db.insert(quizQuestions).values(v);
  }
  await db.update(quizzes).set({ updatedAt: new Date() }).where(eq(quizzes.id, q.id));
  res.json(await db.select().from(quizQuestions).where(eq(quizQuestions.quizId, q.id)).orderBy(asc(quizQuestions.position)));
});

/** Résultats : par élève (note retenue, tentatives) et par question (taux de réussite). */
learningRouter.get('/learning/quizzes/:id/results', async (req, res) => {
  const q = await ownQuiz(req, parse(zId, req.params.id));
  const [cs] = await db.select().from(classSubjects).where(eq(classSubjects.id, q.classSubjectId));
  const roster = await db.select().from(students).where(and(eq(students.classId, cs.classId), eq(students.status, 'ACTIVE'))).orderBy(asc(students.lastName), asc(students.firstName));
  const atts = await db.select().from(quizAttempts).where(eq(quizAttempts.quizId, q.id)).orderBy(asc(quizAttempts.startedAt));
  const qs = await db.select().from(quizQuestions).where(eq(quizQuestions.quizId, q.id)).orderBy(asc(quizQuestions.position));
  const submitted = atts.filter((a) => a.submittedAt);
  res.json({
    students: roster.map((s) => {
      const mine = atts.filter((a) => a.studentId === s.id);
      return { studentId: s.id, name: `${s.lastName} ${s.firstName}`, matricule: s.matricule, attempts: mine.filter((a) => a.submittedAt).length,
        percent: retainedScore(mine, q.settings.scoring ?? 'BEST'), lastAt: mine.at(-1)?.submittedAt ?? null, inProgress: mine.some((a) => !a.submittedAt) };
    }),
    questions: qs.map((x) => {
      const ds = submitted.map((a) => a.details[x.id]).filter(Boolean);
      return { id: x.id, prompt: x.prompt, competency: x.competency, points: x.points, answered: ds.length, successRate: ds.length ? Math.round((ds.filter((d) => d.correct).length / ds.length) * 100) : null };
    }),
  });
});

/** Reporte la note retenue de chaque élève dans le carnet de notes (évaluation en brouillon, sur 20). */
learningRouter.post('/learning/quizzes/:id/to-assessment', async (req, res) => {
  const q = await ownQuiz(req, parse(zId, req.params.id));
  const { periodId, weight } = parse(z.object({ periodId: zId, weight: z.number().min(0.5).max(5).default(1) }), req.body);
  const [cs] = await db.select().from(classSubjects).where(eq(classSubjects.id, q.classSubjectId));
  const [p] = await db.select().from(periods).where(eq(periods.id, periodId));
  const [cls] = await db.select().from(classes).where(eq(classes.id, cs.classId));
  if (!p || p.yearId !== cls.yearId) throw badRequest('Période d’une autre année');
  if (p.isClosed) throw badRequest('Période clôturée');
  const atts = await db.select().from(quizAttempts).where(eq(quizAttempts.quizId, q.id));
  const roster = await db.select({ id: students.id }).from(students).where(and(eq(students.classId, cs.classId), eq(students.status, 'ACTIVE')));
  const [a] = await db.insert(assessments).values({ classSubjectId: q.classSubjectId, periodId, title: `Exercice en ligne : ${q.title}`.slice(0, 160), type: 'INTERROGATION',
    date: new Date().toISOString().slice(0, 10), maxScore: 20, weight, status: 'DRAFT', createdBy: me(req).id }).returning();
  const rows = roster.map((s) => { const pc = retainedScore(atts.filter((x) => x.studentId === s.id), q.settings.scoring ?? 'BEST'); return { assessmentId: a.id, studentId: s.id, absent: pc === null, score: pc === null ? null : Math.round((pc / 100) * 20 * 4) / 4 }; });
  if (rows.length) await db.insert(grades).values(rows);
  await audit(req, { action: 'CREATE', entity: 'assessment', entityId: a.id, after: { fromQuiz: q.id, graded: rows.filter((r) => !r.absent).length } });
  res.status(201).json({ assessmentId: a.id, graded: rows.filter((r) => !r.absent).length, missing: rows.filter((r) => r.absent).length });
});

/** Auto-évaluations de la classe : niveau moyen par compétence et nombre d'élèves en difficulté. */
learningRouter.get('/learning/self-assessments', async (req, res) => {
  const { classSubjectId } = parse(z.object({ classSubjectId: zId }), req.query);
  const u = me(req);
  const [cs] = await db.select().from(classSubjects).where(eq(classSubjects.id, classSubjectId));
  if (!cs) throw notFound();
  if (u.role === 'TEACHER' && cs.teacherId !== u.id && !(await teacherClassIds(u.id)).includes(cs.classId)) throw forbidden();
  await assertClassAccess(u, cs.classId);
  const r = await db.execute(sql`
    SELECT competency, round(avg(level)::numeric, 2)::float AS avg, count(*)::int AS n, count(*) FILTER (WHERE level <= 1)::int AS struggling
    FROM (SELECT DISTINCT ON (student_id, competency) student_id, competency, level FROM self_assessments WHERE class_subject_id = ${classSubjectId} ORDER BY student_id, competency, created_at DESC) last
    GROUP BY competency ORDER BY avg ASC`);
  res.json(r.rows);
});

async function announceToClass(classSubjectId: string, title: string, body: string) {
  const [cs] = await db.select().from(classSubjects).where(eq(classSubjects.id, classSubjectId));
  const acc = await db.select({ id: users.id, studentId: users.studentId }).from(users).innerJoin(students, eq(students.id, users.studentId))
    .where(and(eq(users.role, 'STUDENT'), eq(users.isActive, true), eq(students.classId, cs.classId)));
  await notify(acc.map((a) => ({ userId: a.id, studentId: a.studentId, type: 'HOMEWORK' as const, title, body })));
}

// ═══ Comptes élèves (administration) ═══
export const studentAccountsRouter = Router();
studentAccountsRouter.use('/student-accounts', requireRole(...ADMINS));

studentAccountsRouter.get('/student-accounts', async (req, res) => {
  const sid = schoolScope(req);
  const { classId } = parse(z.object({ classId: zId.optional() }), req.query);
  const rows = await db.select({ s: students, c: classes, u: users }).from(students).leftJoin(classes, eq(classes.id, students.classId))
    .leftJoin(users, and(eq(users.studentId, students.id), eq(users.role, 'STUDENT')))
    .where(and(eq(students.schoolId, sid), eq(students.status, 'ACTIVE'), classId ? eq(students.classId, classId) : undefined)).orderBy(asc(classes.name), asc(students.lastName));
  res.json(rows.map((r) => ({ studentId: r.s.id, name: `${r.s.lastName} ${r.s.firstName}`, matricule: r.s.matricule, className: r.c?.name ?? null, level: r.c?.level ?? null,
    account: r.u ? { id: r.u.id, username: r.u.username, isActive: r.u.isActive, lastLoginAt: r.u.lastLoginAt, mustChangePassword: r.u.mustChangePassword } : null })));
});

async function uniqueUsername(base: string) {
  let name = base, i = 1;
  while ((await db.select({ id: users.id }).from(users).where(sql`lower(${users.username}) = ${name.toLowerCase()}`)).length) name = `${base}${++i}`;
  return name;
}

/** Crée (ou réinitialise) les accès d'élèves : identifiant + mot de passe provisoire, à remettre en main propre. */
studentAccountsRouter.post('/student-accounts', async (req, res) => {
  const sid = schoolScope(req);
  const { studentIds, reset } = parse(z.object({ studentIds: z.array(zId).min(1).max(500), reset: z.boolean().default(false) }), req.body);
  const space = await schoolSpace(sid);
  const out: { studentId: string; name: string; className: string | null; username: string; password: string | null; created: boolean }[] = [];
  for (const id of studentIds) {
    const st = await assertStudentAccess(me(req), id);
    if (st.schoolId !== sid) throw badRequest('Élève d’un autre établissement');
    const [cls] = st.classId ? await db.select().from(classes).where(eq(classes.id, st.classId)) : [];
    const [cur] = await db.select().from(users).where(and(eq(users.studentId, st.id), eq(users.role, 'STUDENT')));
    if (cur && !reset) { out.push({ studentId: st.id, name: `${st.lastName} ${st.firstName}`, className: cls?.name ?? null, username: cur.username ?? '', password: null, created: false }); continue; }
    const password = tempPassword(10);
    if (cur) {
      await db.update(users).set({ passwordHash: await hashPassword(password), mustChangePassword: true, isActive: true, failedLogins: 0, lockedUntil: null }).where(eq(users.id, cur.id));
      await revokeAllSessions(cur.id, db);
      out.push({ studentId: st.id, name: `${st.lastName} ${st.firstName}`, className: cls?.name ?? null, username: cur.username ?? '', password, created: false });
    } else {
      const [sch] = await db.select({ code: schools.code }).from(schools).where(eq(schools.id, sid));
      const username = await uniqueUsername(makeUsername(space.usernameFormat, st, sch.code));
      await db.insert(users).values({ schoolId: sid, role: 'STUDENT', studentId: st.id, username, firstName: st.firstName, lastName: st.lastName,
        passwordHash: await hashPassword(password), mustChangePassword: true, notifyPrefs: { push: true, sms: false, email: false } });
      out.push({ studentId: st.id, name: `${st.lastName} ${st.firstName}`, className: cls?.name ?? null, username, password, created: true });
    }
  }
  await audit(req, { action: reset ? 'STUDENT_ACCOUNTS_RESET' : 'STUDENT_ACCOUNTS_CREATE', entity: 'student', after: { count: out.filter((o) => o.password).length } });
  res.status(201).json(out);
});

studentAccountsRouter.patch('/student-accounts/:userId', async (req, res) => {
  const sid = schoolScope(req);
  const { isActive } = parse(z.object({ isActive: z.boolean() }), req.body);
  const [u] = await db.select().from(users).where(and(eq(users.id, parse(zId, req.params.userId)), eq(users.role, 'STUDENT'), eq(users.schoolId, sid)));
  if (!u) throw notFound();
  await db.update(users).set({ isActive }).where(eq(users.id, u.id));
  if (!isActive) await revokeAllSessions(u.id, db);
  await audit(req, { action: isActive ? 'ENABLE' : 'DISABLE', entity: 'user', entityId: u.id });
  res.json({ ok: true });
});

