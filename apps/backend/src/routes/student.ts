import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { and, asc, desc, eq, gte, inArray, sql } from 'drizzle-orm';
import { db, schema } from '../db/index.js';
import { parse, zId } from '../lib/validate.js';
import { badRequest, forbidden, notFound } from '../lib/errors.js';
import { me, requireRole } from '../middleware/auth.js';
import { studentIdOf } from '../lib/access.js';
import { audit } from '../lib/audit.js';
import { availability, correctionVisible, gradeAttempt, quizSettings, retainedScore, shuffle, spaceSettings, withinHours, type Space, type SpaceFeature } from '../lib/learning.js';
import { computeStudentReport } from '../lib/grades.js';
import { listHomework, listResources, timetableOf } from './academics.js';

const { students, classes, schools, classSubjects, subjects, courses, courseLessons, quizzes, quizQuestions, quizAttempts, lessonProgress, selfAssessments, periods, homework, users, files } = schema;
type Ctx = { student: typeof students.$inferSelect; cls: typeof classes.$inferSelect | null; school: typeof schools.$inferSelect; space: Space };
declare module 'express-serve-static-core' { interface Request { learner?: Ctx } }

export const studentRouter = Router();
studentRouter.use(requireRole('STUDENT'));

/** Contexte de l'élève connecté + garde-fous de l'établissement (module, niveau, plage horaire). */
studentRouter.use(async (req: Request, _res: Response, next: NextFunction) => {
  try {
    const sid = await studentIdOf(me(req).id);
    if (!sid) throw forbidden('Compte élève non rattaché');
    const [student] = await db.select().from(students).where(eq(students.id, sid));
    if (!student || student.status !== 'ACTIVE') throw forbidden('Inscription inactive');
    const [school] = await db.select().from(schools).where(eq(schools.id, student.schoolId));
    const [cls] = student.classId ? await db.select().from(classes).where(eq(classes.id, student.classId)) : [];
    const space = spaceSettings(school.settings);
    if (!space.enabled) throw forbidden(`${space.label.space} n’est pas activé par l’établissement`);
    if (space.levels.length && !(cls && space.levels.includes(cls.level))) throw forbidden(`${space.label.space} n’est pas encore ouvert pour votre niveau`);
    if (!withinHours(space.accessHours)) throw forbidden(`${space.label.space} est accessible de ${space.accessHours!.from} à ${space.accessHours!.to}`);
    req.learner = { student, cls: cls ?? null, school, space };
    next();
  } catch (e) { next(e); }
});
const L = (req: Request) => req.learner!;
const feature = (req: Request, f: SpaceFeature) => { if (!L(req).space.features[f]) throw forbidden('Rubrique non activée par l’établissement'); };

/** Matières de la classe de l'élève. */
async function mySubjects(classId: string | null) {
  if (!classId) return [];
  const rows = await db.select({ cs: classSubjects, s: subjects, t: users }).from(classSubjects).innerJoin(subjects, eq(subjects.id, classSubjects.subjectId))
    .leftJoin(users, eq(users.id, classSubjects.teacherId)).where(eq(classSubjects.classId, classId)).orderBy(asc(subjects.name));
  return rows.map((r) => ({ id: r.cs.id, name: r.s.name, nameAr: r.s.nameAr, code: r.s.code, color: r.s.color, teacher: r.t ? `${r.t.firstName} ${r.t.lastName}` : null }));
}
const publishedCourse = sql`${courses.status} = 'PUBLISHED' AND (${courses.publishAt} IS NULL OR ${courses.publishAt} <= now())`;

studentRouter.get('/me', async (req, res) => {
  const { student: s, cls, school, space } = L(req);
  res.json({
    id: s.id, firstName: s.firstName, lastName: s.lastName, matricule: s.matricule, className: cls?.name ?? null, level: cls?.level ?? null,
    school: { id: school.id, name: school.name, slug: school.slug, gradeScale: school.settings.gradeScale, languages: school.settings.languages ?? ['fr'] },
    space: { audience: space.audience, label: space.label, features: space.features, selfScale: space.selfScale, welcomeMessage: space.welcomeMessage },
    subjects: await mySubjects(cls?.id ?? null),
  });
});

/** Tableau de bord : progression, exercices à faire, devoirs proches, cours du jour. */
studentRouter.get('/dashboard', async (req, res) => {
  const { student: s, cls, space } = L(req);
  if (!cls) return res.json({ progress: 0, todo: [], homework: [], today: [], recent: [], streak: 0 });
  const subs = await mySubjects(cls.id);
  const csIds = subs.map((x) => x.id);
  const cs = csIds.length ? csIds : ['00000000-0000-0000-0000-000000000000'];
  const allLessons = await db.select({ id: courseLessons.id }).from(courseLessons).innerJoin(courses, eq(courses.id, courseLessons.courseId))
    .where(and(inArray(courses.classSubjectId, cs), publishedCourse, eq(courseLessons.published, true)));
  const done = allLessons.length ? await db.select({ id: lessonProgress.lessonId }).from(lessonProgress).where(and(eq(lessonProgress.studentId, s.id), inArray(lessonProgress.lessonId, allLessons.map((l) => l.id)))) : [];
  const qz = space.features.exercises ? await db.select().from(quizzes).where(and(inArray(quizzes.classSubjectId, cs), eq(quizzes.status, 'PUBLISHED'))) : [];
  const atts = qz.length ? await db.select().from(quizAttempts).where(and(eq(quizAttempts.studentId, s.id), inArray(quizAttempts.quizId, qz.map((q) => q.id)))) : [];
  const todo = qz.filter((q) => availability(q).open && !atts.some((a) => a.quizId === q.id && a.submittedAt))
    .map((q) => ({ id: q.id, title: q.title, kind: q.kind, subject: subs.find((x) => x.id === q.classSubjectId), closesAt: q.settings.closesAt ?? null }))
    .sort((a, b) => String(a.closesAt ?? '9').localeCompare(String(b.closesAt ?? '9'))).slice(0, 6);
  const recent = atts.filter((a) => a.submittedAt).sort((a, b) => +b.submittedAt! - +a.submittedAt!).slice(0, 5).map((a) => {
    const q = qz.find((x) => x.id === a.quizId)!;
    return { quizId: q.id, title: q.title, percent: a.maxScore ? Math.round((a.score! / a.maxScore) * 100) : null, at: a.submittedAt, subject: subs.find((x) => x.id === q.classSubjectId) };
  });
  // Série : jours consécutifs avec une activité (leçon terminée ou exercice rendu)
  const days = new Set([...(await db.select({ d: sql<string>`to_char(${lessonProgress.completedAt} AT TIME ZONE 'Africa/Bamako', 'YYYY-MM-DD')` }).from(lessonProgress).where(eq(lessonProgress.studentId, s.id))).map((x) => x.d),
    ...atts.filter((a) => a.submittedAt).map((a) => a.submittedAt!.toISOString().slice(0, 10))]);
  let streak = 0;
  for (let d = new Date(); days.has(d.toISOString().slice(0, 10)); d.setDate(d.getDate() - 1)) streak++;
  const iso = new Date().toISOString().slice(0, 10);
  const hw = space.features.homework ? (await listHomework([eq(classes.id, cls.id), gte(homework.dueDate, iso)])).slice(0, 5) : [];
  const dow = ((new Date().getDay() + 6) % 7) + 1;
  const today = space.features.timetable ? (await timetableOf(cls.id)).filter((t) => t.dayOfWeek === dow) : [];
  res.json({ progress: allLessons.length ? Math.round((done.length / allLessons.length) * 100) : 0, lessonsDone: done.length, lessonsTotal: allLessons.length, todo, homework: hw, today, recent, streak,
    quizzesDone: new Set(atts.filter((a) => a.submittedAt).map((a) => a.quizId)).size, quizzesTotal: qz.length });
});

// ─── Cours ───
studentRouter.get('/courses', async (req, res) => {
  feature(req, 'courses');
  const { student: s, cls } = L(req);
  const subs = await mySubjects(cls?.id ?? null);
  if (!subs.length) return res.json([]);
  const rows = await db.select().from(courses).where(and(inArray(courses.classSubjectId, subs.map((x) => x.id)), publishedCourse)).orderBy(asc(courses.position), asc(courses.createdAt));
  const ls = rows.length ? await db.select({ id: courseLessons.id, courseId: courseLessons.courseId, min: courseLessons.durationMin }).from(courseLessons)
    .where(and(inArray(courseLessons.courseId, rows.map((r) => r.id)), eq(courseLessons.published, true))) : [];
  const done = ls.length ? await db.select({ id: lessonProgress.lessonId }).from(lessonProgress).where(and(eq(lessonProgress.studentId, s.id), inArray(lessonProgress.lessonId, ls.map((l) => l.id)))) : [];
  res.json(rows.map((r) => {
    const mine = ls.filter((l) => l.courseId === r.id);
    const d = mine.filter((l) => done.some((x) => x.id === l.id)).length;
    return { id: r.id, title: r.title, description: r.description, color: r.color, subject: subs.find((x) => x.id === r.classSubjectId), lessons: mine.length, done: d,
      minutes: mine.reduce((t, l) => t + (l.min ?? 0), 0), progress: mine.length ? Math.round((d / mine.length) * 100) : 0 };
  }));
});

async function myCourse(req: Request, id: string) {
  const { cls } = L(req);
  const [c] = await db.select().from(courses).where(and(eq(courses.id, id), publishedCourse));
  if (!c) throw notFound('Cours introuvable');
  const [cs] = await db.select().from(classSubjects).where(eq(classSubjects.id, c.classSubjectId));
  if (!cls || cs.classId !== cls.id) throw notFound('Cours introuvable');
  return c;
}
studentRouter.get('/courses/:id', async (req, res) => {
  feature(req, 'courses');
  const c = await myCourse(req, parse(zId, req.params.id));
  const subs = await mySubjects(L(req).cls!.id);
  const ls = await db.select().from(courseLessons).where(and(eq(courseLessons.courseId, c.id), eq(courseLessons.published, true))).orderBy(asc(courseLessons.position), asc(courseLessons.createdAt));
  const done = ls.length ? await db.select().from(lessonProgress).where(and(eq(lessonProgress.studentId, L(req).student.id), inArray(lessonProgress.lessonId, ls.map((l) => l.id)))) : [];
  const att = ls.length ? await db.select({ id: files.id, ownerId: files.ownerId, filename: files.filename, mimeType: files.mimeType, size: files.size }).from(files)
    .where(and(eq(files.ownerType, 'lesson'), inArray(files.ownerId, ls.map((l) => l.id)))) : [];
  const qs = L(req).space.features.exercises ? await db.select({ id: quizzes.id, title: quizzes.title, kind: quizzes.kind, lessonId: quizzes.lessonId }).from(quizzes)
    .where(and(eq(quizzes.courseId, c.id), eq(quizzes.status, 'PUBLISHED'))) : [];
  res.json({ id: c.id, title: c.title, description: c.description, color: c.color, subject: subs.find((x) => x.id === c.classSubjectId),
    lessons: ls.map((l) => ({ id: l.id, title: l.title, content: l.content, videoUrl: l.videoUrl, durationMin: l.durationMin, done: done.some((d) => d.lessonId === l.id),
      attachments: att.filter((a) => a.ownerId === l.id), quizzes: qs.filter((q) => q.lessonId === l.id) })),
    quizzes: qs.filter((q) => !q.lessonId) });
});

studentRouter.post('/lessons/:id/complete', async (req, res) => {
  feature(req, 'courses');
  const id = parse(zId, req.params.id);
  const [l] = await db.select().from(courseLessons).where(and(eq(courseLessons.id, id), eq(courseLessons.published, true)));
  if (!l) throw notFound();
  await myCourse(req, l.courseId);
  const { done } = parse(z.object({ done: z.boolean().default(true) }), req.body ?? {});
  if (done) await db.insert(lessonProgress).values({ lessonId: l.id, studentId: L(req).student.id }).onConflictDoNothing();
  else await db.delete(lessonProgress).where(and(eq(lessonProgress.lessonId, l.id), eq(lessonProgress.studentId, L(req).student.id)));
  res.json({ ok: true, done });
});

// ─── Exercices ───
async function myQuiz(req: Request, id: string) {
  const { cls } = L(req);
  const [q] = await db.select().from(quizzes).where(eq(quizzes.id, id));
  if (!q || q.status === 'DRAFT') throw notFound('Exercice introuvable');
  const [cs] = await db.select().from(classSubjects).where(eq(classSubjects.id, q.classSubjectId));
  if (!cls || cs.classId !== cls.id) throw notFound('Exercice introuvable');
  return q;
}
studentRouter.get('/quizzes', async (req, res) => {
  feature(req, 'exercises');
  const { student: s, cls, space } = L(req);
  const subs = await mySubjects(cls?.id ?? null);
  if (!subs.length) return res.json([]);
  const qz = await db.select().from(quizzes).where(and(inArray(quizzes.classSubjectId, subs.map((x) => x.id)), sql`${quizzes.status} <> 'DRAFT'`)).orderBy(desc(quizzes.createdAt));
  const atts = qz.length ? await db.select().from(quizAttempts).where(and(eq(quizAttempts.studentId, s.id), inArray(quizAttempts.quizId, qz.map((q) => q.id)))) : [];
  const qn = qz.length ? await db.select({ quizId: quizQuestions.quizId, n: sql<number>`count(*)::int` }).from(quizQuestions).where(inArray(quizQuestions.quizId, qz.map((q) => q.id))).groupBy(quizQuestions.quizId) : [];
  res.json(qz.map((q) => {
    const st = quizSettings(q.settings, space);
    const mine = atts.filter((a) => a.quizId === q.id);
    const used = mine.filter((a) => a.submittedAt).length;
    const av = availability(q);
    return { id: q.id, title: q.title, description: q.description, kind: q.kind, subject: subs.find((x) => x.id === q.classSubjectId), questions: qn.find((x) => x.quizId === q.id)?.n ?? 0,
      timeLimitMin: st.timeLimitMin, maxAttempts: st.maxAttempts, attemptsUsed: used, inProgress: mine.find((a) => !a.submittedAt)?.id ?? null,
      best: retainedScore(mine, st.scoring), passPercent: st.passPercent, open: av.open && (st.maxAttempts === 0 || used < st.maxAttempts), reason: av.open ? (st.maxAttempts && used >= st.maxAttempts ? 'Tentatives épuisées' : null) : av.reason,
      closesAt: st.closesAt ?? null, opensAt: st.opensAt ?? null };
  }));
});

/** Questions présentées à l'élève : jamais les réponses ni les explications. */
const forStudent = (q: typeof quizQuestions.$inferSelect) => ({ id: q.id, type: q.type, prompt: q.prompt, choices: q.choices, points: q.points, competency: q.competency });

studentRouter.post('/quizzes/:id/attempts', async (req, res) => {
  feature(req, 'exercises');
  const q = await myQuiz(req, parse(zId, req.params.id));
  const { student: s, space } = L(req);
  const st = quizSettings(q.settings, space);
  const av = availability(q);
  if (!av.open) throw badRequest(av.reason);
  const mine = await db.select().from(quizAttempts).where(and(eq(quizAttempts.quizId, q.id), eq(quizAttempts.studentId, s.id))).orderBy(asc(quizAttempts.startedAt));
  const qs = await db.select().from(quizQuestions).where(eq(quizQuestions.quizId, q.id)).orderBy(asc(quizQuestions.position));
  const open = mine.find((a) => !a.submittedAt);
  // Une tentative en cours est reprise (pas de nouvelle tentative en rechargeant la page)
  let attempt = open;
  if (!attempt) {
    if (st.maxAttempts && mine.length >= st.maxAttempts) throw badRequest('Vous avez utilisé toutes vos tentatives');
    [attempt] = await db.insert(quizAttempts).values({ quizId: q.id, studentId: s.id, questionOrder: (st.shuffleQuestions ? shuffle(qs) : qs).map((x) => x.id) }).returning();
  }
  const order = attempt.questionOrder.length ? attempt.questionOrder : qs.map((x) => x.id);
  const deadline = st.timeLimitMin ? new Date(attempt.startedAt.getTime() + st.timeLimitMin * 60_000) : null;
  res.status(open ? 200 : 201).json({ attemptId: attempt.id, quiz: { id: q.id, title: q.title, description: q.description, kind: q.kind }, deadline, savedAnswers: attempt.answers,
    attemptNumber: mine.filter((a) => a.submittedAt).length + 1, maxAttempts: st.maxAttempts,
    questions: order.map((id) => qs.find((x) => x.id === id)).filter((x): x is NonNullable<typeof x> => !!x).map(forStudent) });
});

const zAnswers = z.record(zId, z.union([z.number(), z.boolean(), z.string().max(500), z.array(z.number().int()).max(10)]));
/** Sauvegarde intermédiaire (connexion instable) sans rendre la copie. */
studentRouter.patch('/attempts/:id', async (req, res) => {
  const a = await myAttempt(req, parse(zId, req.params.id));
  if (a.submittedAt) throw badRequest('Copie déjà rendue');
  const q = await myQuiz(req, a.quizId);
  if (lateness(a, q, L(req).space).late) throw badRequest('Temps écoulé : la copie ne peut plus être modifiée');
  const answers = parse(zAnswers, req.body.answers ?? {});
  await db.update(quizAttempts).set({ answers }).where(eq(quizAttempts.id, a.id));
  res.json({ ok: true });
});

/** Copie hors délai : durée écoulée ou exercice fermé (tolérance de 2 minutes pour la latence réseau). */
function lateness(a: typeof quizAttempts.$inferSelect, q: typeof quizzes.$inferSelect, space: Space) {
  const st = quizSettings(q.settings, space);
  const grace = 2 * 60_000, now = Date.now();
  const overTime = !!st.timeLimitMin && now > a.startedAt.getTime() + st.timeLimitMin * 60_000 + grace;
  const closed = q.status === 'CLOSED' || (!!st.closesAt && now > new Date(st.closesAt).getTime() + grace);
  return { late: overTime || closed };
}

async function myAttempt(req: Request, id: string) {
  const [a] = await db.select().from(quizAttempts).where(eq(quizAttempts.id, id));
  if (!a || a.studentId !== L(req).student.id) throw notFound('Tentative introuvable');
  return a;
}

async function review(req: Request, a: typeof quizAttempts.$inferSelect) {
  const q = await myQuiz(req, a.quizId);
  const st = quizSettings(q.settings, L(req).space);
  const used = (await db.select({ n: sql<number>`count(*)::int` }).from(quizAttempts).where(and(eq(quizAttempts.quizId, q.id), eq(quizAttempts.studentId, a.studentId), sql`${quizAttempts.submittedAt} IS NOT NULL`)))[0].n;
  const av = availability(q);
  const show = correctionVisible(st.showCorrection, { attemptsUsed: used, maxAttempts: st.maxAttempts, closed: !!('closed' in av && av.closed) });
  const qs = await db.select().from(quizQuestions).where(eq(quizQuestions.quizId, q.id)).orderBy(asc(quizQuestions.position));
  const percent = a.maxScore ? Math.round(((a.score ?? 0) / a.maxScore) * 100) : 0;
  return {
    attemptId: a.id, quizId: q.id, title: q.title, score: a.score, maxScore: a.maxScore, percent, passed: percent >= st.passPercent, submittedAt: a.submittedAt,
    attemptsUsed: used, maxAttempts: st.maxAttempts, canRetry: av.open && (st.maxAttempts === 0 || used < st.maxAttempts), correctionShown: show,
    correctionPolicy: st.showCorrection,
    questions: (a.questionOrder.length ? a.questionOrder : qs.map((x) => x.id)).map((id) => qs.find((x) => x.id === id)).filter((x): x is NonNullable<typeof x> => !!x).map((x) => ({
      ...forStudent(x), given: a.answers[x.id] ?? null, correct: a.details[x.id]?.correct ?? false, earned: a.details[x.id]?.points ?? 0,
      ...(show ? { answer: x.answer, explanation: x.explanation } : {}),
    })),
  };
}

studentRouter.post('/attempts/:id/submit', async (req, res) => {
  feature(req, 'exercises');
  const a = await myAttempt(req, parse(zId, req.params.id));
  if (a.submittedAt) throw badRequest('Copie déjà rendue');
  const q = await myQuiz(req, a.quizId);
  const { late } = lateness(a, q, L(req).space);
  // Hors délai (durée dépassée ou exercice fermé) : seules les réponses enregistrées à temps sont corrigées,
  // pour qu'un corrigé publié à la fermeture ne puisse pas servir à compléter une copie restée ouverte.
  const answers = late ? a.answers : parse(zAnswers, (req.body as { answers?: unknown })?.answers ?? {});
  const qs = await db.select().from(quizQuestions).where(eq(quizQuestions.quizId, q.id));
  const g = gradeAttempt(qs, answers);
  const [done] = await db.update(quizAttempts).set({ answers, score: g.score, maxScore: g.maxScore, details: { ...g.details, ...(late ? { _late: { correct: false, points: 0 } } : {}) }, submittedAt: new Date() })
    .where(and(eq(quizAttempts.id, a.id), sql`${quizAttempts.submittedAt} IS NULL`)).returning();
  if (!done) throw badRequest('Copie déjà rendue');
  await audit(req, { action: 'QUIZ_SUBMIT', entity: 'quiz_attempt', entityId: a.id, schoolId: L(req).school.id, after: { quiz: q.id, score: g.score, max: g.maxScore, late } });
  res.json(await review(req, done));
});

studentRouter.get('/attempts/:id', async (req, res) => {
  feature(req, 'exercises');
  const a = await myAttempt(req, parse(zId, req.params.id));
  if (!a.submittedAt) throw badRequest('Tentative en cours');
  res.json(await review(req, a));
});

studentRouter.get('/quizzes/:id/history', async (req, res) => {
  feature(req, 'exercises');
  const q = await myQuiz(req, parse(zId, req.params.id));
  const rows = await db.select().from(quizAttempts).where(and(eq(quizAttempts.quizId, q.id), eq(quizAttempts.studentId, L(req).student.id), sql`${quizAttempts.submittedAt} IS NOT NULL`)).orderBy(asc(quizAttempts.submittedAt));
  res.json(rows.map((a) => ({ id: a.id, submittedAt: a.submittedAt, percent: a.maxScore ? Math.round((a.score! / a.maxScore) * 100) : 0 })));
});

// ─── Auto-évaluation ───
studentRouter.get('/self-assessment', async (req, res) => {
  feature(req, 'selfAssessment');
  const { student: s, cls, space } = L(req);
  const subs = await mySubjects(cls?.id ?? null);
  if (!subs.length) return res.json({ scale: space.selfScale, subjects: [] });
  const ids = subs.map((x) => x.id);
  // Compétences : chapitres publiés et compétences visées par les exercices
  const chapters = await db.select({ cs: courses.classSubjectId, t: courses.title }).from(courses).where(and(inArray(courses.classSubjectId, ids), publishedCourse)).orderBy(asc(courses.position));
  const tags = await db.selectDistinct({ cs: quizzes.classSubjectId, t: quizQuestions.competency }).from(quizQuestions).innerJoin(quizzes, eq(quizzes.id, quizQuestions.quizId))
    .where(and(inArray(quizzes.classSubjectId, ids), sql`${quizzes.status} <> 'DRAFT'`, sql`${quizQuestions.competency} IS NOT NULL`));
  const hist = await db.select().from(selfAssessments).where(eq(selfAssessments.studentId, s.id)).orderBy(asc(selfAssessments.createdAt));
  // Réussite mesurée aux exercices, par compétence, à mettre en regard du ressenti
  const measured = (await db.execute(sql`SELECT q.class_subject_id AS cs, qq.competency AS c, round(avg((a.details -> qq.id::text ->> 'points')::float / qq.points) * 100)::int AS pct
    FROM quiz_attempts a JOIN quizzes q ON q.id = a.quiz_id JOIN quiz_questions qq ON qq.quiz_id = q.id
    WHERE a.student_id = ${s.id} AND a.submitted_at IS NOT NULL AND qq.competency IS NOT NULL AND a.details ? qq.id::text GROUP BY 1, 2`)).rows as { cs: string; c: string; pct: number }[];
  res.json({
    scale: space.selfScale,
    subjects: subs.map((sub) => {
      const comps = [...new Set([...chapters.filter((c) => c.cs === sub.id).map((c) => c.t), ...tags.filter((t) => t.cs === sub.id).map((t) => t.t!)])];
      return { ...sub, competencies: comps.map((c) => {
        const h = hist.filter((x) => x.classSubjectId === sub.id && x.competency === c);
        return { name: c, level: h.at(-1)?.level ?? null, note: h.at(-1)?.note ?? '', history: h.map((x) => ({ level: x.level, at: x.createdAt })), measured: measured.find((m) => m.cs === sub.id && m.c === c)?.pct ?? null };
      }) };
    }).filter((x) => x.competencies.length),
  });
});

studentRouter.post('/self-assessment', async (req, res) => {
  feature(req, 'selfAssessment');
  const b = parse(z.object({ classSubjectId: zId, competency: z.string().min(1).max(160), level: z.number().int().min(1).max(4), note: z.string().max(500).default('') }), req.body);
  const subs = await mySubjects(L(req).cls?.id ?? null);
  if (!subs.some((x) => x.id === b.classSubjectId)) throw forbidden();
  const [r] = await db.insert(selfAssessments).values({ ...b, studentId: L(req).student.id }).returning();
  res.status(201).json(r);
});

// ─── Notes, emploi du temps, devoirs (selon les rubriques ouvertes) ───
async function currentPeriodOf(classId: string) {
  const [cls] = await db.select().from(classes).where(eq(classes.id, classId));
  const ps = await db.select().from(periods).where(eq(periods.yearId, cls.yearId)).orderBy(asc(periods.position));
  const iso = new Date().toISOString().slice(0, 10);
  return { periods: ps, current: ps.find((p) => p.startDate <= iso && p.endDate >= iso) ?? ps.filter((p) => p.startDate <= iso).at(-1) ?? ps[0] };
}
studentRouter.get('/grades', async (req, res) => {
  feature(req, 'grades');
  const { student: s, cls, school } = L(req);
  if (!cls) return res.json(null);
  const { periods: ps, current } = await currentPeriodOf(cls.id);
  const { periodId } = parse(z.object({ periodId: zId.optional() }), req.query);
  const pid = periodId ?? current?.id;
  if (!pid || !ps.some((p) => p.id === pid)) return res.json({ periods: ps, report: null });
  const rep = await computeStudentReport(s.id, pid);
  const showRank = school.settings.showRank;
  res.json({ periods: ps.map((p) => ({ id: p.id, name: p.name })), periodId: pid, report: rep?.student ? {
    scale: rep.scale, classAverage: rep.classAverage, generalAverage: rep.student.generalAverage, rank: showRank ? rep.student.rank : null, studentCount: rep.studentCount,
    subjects: rep.student.subjects.map((x) => ({ ...x, rank: showRank ? x.rank : null })),
  } : null });
});
studentRouter.get('/timetable', async (req, res) => {
  feature(req, 'timetable');
  res.json(L(req).cls ? await timetableOf(L(req).cls!.id) : []);
});
studentRouter.get('/homework', async (req, res) => {
  feature(req, 'homework');
  const { cls } = L(req);
  if (!cls) return res.json({ homework: [], resources: [] });
  const from = new Date(Date.now() - 14 * 86400_000).toISOString().slice(0, 10);
  res.json({ homework: await listHomework([eq(classes.id, cls.id), gte(homework.dueDate, from)]), resources: await listResources([eq(classes.id, cls.id)], true) });
});

/** Classement de la classe aux exercices (désactivé par défaut ; prénoms seulement). */
studentRouter.get('/leaderboard', async (req, res) => {
  feature(req, 'leaderboard');
  const { cls, student } = L(req);
  if (!cls) return res.json([]);
  const r = await db.execute(sql`SELECT s.id, s.first_name, round(sum(a.score))::int AS points, count(*)::int AS attempts
    FROM quiz_attempts a JOIN students s ON s.id = a.student_id WHERE s.class_id = ${cls.id} AND a.submitted_at IS NOT NULL AND a.submitted_at > now() - interval '30 days'
    GROUP BY s.id, s.first_name ORDER BY points DESC LIMIT 10`);
  res.json(r.rows.map((x, i) => ({ rank: i + 1, name: x.first_name, points: x.points, me: x.id === student.id })));
});

