import { Router } from 'express';
import { z } from 'zod';
import { and, asc, desc, eq, gte, inArray, lte, sql } from 'drizzle-orm';
import { db, schema } from '../db/index.js';
import { parse, zId } from '../lib/validate.js';
import { me, requireRole } from '../middleware/auth.js';
import { forbidden } from '../lib/errors.js';
import { ALL_MODULES } from '../lib/tenantTemplates.js';
import { assertStudentAccess } from '../lib/access.js';
import { computeStudentReport } from '../lib/grades.js';
import { listHomework, listResources, timetableOf } from './academics.js';
import { announcementsForParent } from './life.js';
import { studentBalance } from './fees.js';
import { spaceSettings } from '../lib/learning.js';

const { students, classes, schools, guardianships, periods, academicYears, attendance, assessments, classSubjects, grades, subjects, notifications } = schema;
export const parentRouter = Router();

type ModuleName = keyof typeof ALL_MODULES;
/** Un module désactivé par l'établissement n'est pas accessible, même par un appel direct à l'API. */
export async function assertModule(schoolId: string, m: ModuleName) {
  const [s] = await db.select({ settings: schools.settings }).from(schools).where(eq(schools.id, schoolId));
  if (s?.settings.modules?.[m] === false) throw forbidden('Cette rubrique n’est pas activée par l’établissement');
}
parentRouter.use(requireRole('PARENT'));

const iso = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return d; };

async function childrenOf(parentId: string) {
  const rows = await db.select({ s: students, c: classes, sc: schools, g: guardianships }).from(guardianships)
    .innerJoin(students, eq(students.id, guardianships.studentId)).innerJoin(schools, eq(schools.id, students.schoolId))
    .leftJoin(classes, eq(classes.id, students.classId))
    .where(and(eq(guardianships.parentId, parentId), eq(guardianships.isActive, true))).orderBy(asc(students.birthDate), asc(students.firstName));
  return rows.map((r) => ({
    id: r.s.id, firstName: r.s.firstName, lastName: r.s.lastName, matricule: r.s.matricule, gender: r.s.gender, birthDate: r.s.birthDate,
    photoFileId: r.s.photoFileId, status: r.s.status, relationship: r.g.relationship,
    classId: r.c?.id ?? null, className: r.c?.name ?? null, level: r.c?.level ?? null, yearId: r.c?.yearId ?? null,
    school: { id: r.sc.id, name: r.sc.name, city: r.sc.city, showRank: r.sc.settings.showRank, currency: r.sc.settings.currency,
      gradeScale: r.sc.settings.gradeScale, labels: r.sc.settings.labels ?? null, modules: { ...ALL_MODULES, ...r.sc.settings.modules } },
  }));
}

/** Période en cours (ou dernière période commencée) pour l'année de la classe. */
async function currentPeriod(yearId: string | null) {
  if (!yearId) return null;
  const ps = await db.select().from(periods).where(eq(periods.yearId, yearId)).orderBy(asc(periods.position));
  const today = iso(new Date());
  return ps.find((p) => p.startDate <= today && today <= p.endDate) ?? [...ps].reverse().find((p) => p.startDate <= today) ?? ps[0] ?? null;
}

parentRouter.get('/children', async (req, res) => {
  res.json(await childrenOf(me(req).id));
});

/** Vue famille consolidée : un résumé par enfant sur un seul écran. */
parentRouter.get('/dashboard', async (req, res) => {
  const u = me(req);
  const kids = await childrenOf(u.id);
  const from = iso(new Date()), to = iso(addDays(7)), monthAgo = iso(addDays(-30));
  const summaries = await Promise.all(kids.map(async (k) => {
    const period = await currentPeriod(k.yearId);
    const report = period ? await computeStudentReport(k.id, period.id) : null;
    const hw = k.classId ? await listHomework([eq(classes.id, k.classId), gte(schema.homework.dueDate, from), lte(schema.homework.dueDate, to)]) : [];
    const att = await db.select().from(attendance).where(and(eq(attendance.studentId, k.id), gte(attendance.date, monthAgo)));
    const lastGrades = await db.select({ g: grades, a: assessments, s: subjects.name, color: subjects.color }).from(grades)
      .innerJoin(assessments, eq(assessments.id, grades.assessmentId)).innerJoin(classSubjects, eq(classSubjects.id, assessments.classSubjectId))
      .innerJoin(subjects, eq(subjects.id, classSubjects.subjectId))
      .where(and(eq(grades.studentId, k.id), eq(assessments.status, 'PUBLISHED'))).orderBy(desc(assessments.publishedAt)).limit(5);
    const fees = await studentBalance(k.id);
    const unread = await db.select({ id: notifications.id }).from(notifications)
      .where(and(eq(notifications.userId, u.id), eq(notifications.studentId, k.id))).orderBy(desc(notifications.createdAt)).limit(50);
    const todayDow = new Date().getDay();
    const tt = k.classId ? (await timetableOf(k.classId)).filter((s) => s.dayOfWeek === todayDow) : [];
    const alerts: { level: 'info' | 'warning' | 'danger'; message: string }[] = [];
    const unjustified = att.filter((a) => a.type === 'ABSENCE' && a.justificationStatus === 'NONE').length;
    if (unjustified) alerts.push({ level: 'warning', message: `${unjustified} absence(s) à justifier` });
    if (fees.overdue > 0) alerts.push({ level: 'danger', message: `Frais en retard : ${fees.overdue.toLocaleString('fr-FR')} ${fees.currency}` });
    if (report?.student?.generalAverage !== null && report?.student?.generalAverage !== undefined && report.student.generalAverage < report.scale / 2)
      alerts.push({ level: 'warning', message: `Moyenne générale inférieure à ${report!.scale / 2}` });
    return {
      child: k,
      period: period ? { id: period.id, name: period.name } : null,
      generalAverage: report?.student?.generalAverage ?? null,
      scale: report?.scale ?? 20,
      rank: k.school.showRank ? report?.student?.rank ?? null : null,
      classSize: report?.studentCount ?? null,
      classAverage: report?.classAverage ?? null,
      lastGrades: lastGrades.map((r) => ({ subject: r.s, color: r.color, title: r.a.title, score: r.g.score, absent: r.g.absent, maxScore: r.a.maxScore, date: r.a.date })),
      upcomingHomework: hw.slice(0, 5),
      homeworkCount: hw.length,
      absences30d: att.filter((a) => a.type === 'ABSENCE').length,
      lates30d: att.filter((a) => a.type === 'RETARD').length,
      fees: { totalDue: fees.totalDue, totalPaid: fees.totalPaid, balance: fees.balance, overdue: fees.overdue, currency: fees.currency },
      todayTimetable: tt,
      notificationCount: unread.length,
      alerts,
    };
  }));
  const anns = await announcementsForParent(u.id);
  res.json({ children: summaries, announcements: anns.slice(0, 5), unreadAnnouncements: anns.filter((a) => !a.isRead).length });
});

parentRouter.get('/children/:id', async (req, res) => {
  const st = await assertStudentAccess(me(req), parse(zId, req.params.id));
  const k = (await childrenOf(me(req).id)).find((c) => c.id === st.id)!;
  const years = await db.select().from(academicYears).where(eq(academicYears.schoolId, st.schoolId)).orderBy(desc(academicYears.startDate));
  const ps = years.length ? await db.select().from(periods).where(inArray(periods.yearId, years.map((y) => y.id))).orderBy(asc(periods.position)) : [];
  const cur = await currentPeriod(k.yearId);
  res.json({ ...k, currentPeriodId: cur?.id ?? null, years: years.map((y) => ({ ...y, periods: ps.filter((p) => p.yearId === y.id) })) });
});

parentRouter.get('/children/:id/grades', async (req, res) => {
  const st = await assertStudentAccess(me(req), parse(zId, req.params.id));
  await assertModule(st.schoolId, 'grades');
  const { periodId } = parse(z.object({ periodId: zId }), req.query);
  const rep = await computeStudentReport(st.id, periodId);
  const [school] = await db.select().from(schools).where(eq(schools.id, st.schoolId));
  if (!rep?.student) return res.json(null);
  const showRank = school.settings.showRank;
  res.json({
    periodId: rep.periodId, periodName: rep.periodName, className: rep.className, scale: rep.scale, studentCount: rep.studentCount, classAverage: rep.classAverage,
    generalAverage: rep.student.generalAverage, rank: showRank ? rep.student.rank : null, generalComment: rep.student.generalComment,
    subjects: rep.student.subjects.map((s) => ({ ...s, rank: showRank ? s.rank : null })),
  });
});

parentRouter.get('/children/:id/homework', async (req, res) => {
  const st = await assertStudentAccess(me(req), parse(zId, req.params.id));
  await assertModule(st.schoolId, 'homework');
  if (!st.classId) return res.json([]);
  const { range } = parse(z.object({ range: z.enum(['week', 'upcoming', 'all']).default('upcoming') }), req.query);
  const conds = [eq(classes.id, st.classId)];
  if (range !== 'all') conds.push(gte(schema.homework.dueDate, iso(new Date())));
  if (range === 'week') conds.push(lte(schema.homework.dueDate, iso(addDays(7))));
  const list = await listHomework(conds);
  res.json(range === 'all' ? list.reverse() : list);
});

parentRouter.get('/children/:id/resources', async (req, res) => {
  const st = await assertStudentAccess(me(req), parse(zId, req.params.id));
  await assertModule(st.schoolId, 'homework');
  if (!st.classId) return res.json([]);
  res.json(await listResources([eq(classes.id, st.classId)], true));
});

parentRouter.get('/children/:id/timetable', async (req, res) => {
  const st = await assertStudentAccess(me(req), parse(zId, req.params.id));
  await assertModule(st.schoolId, 'timetable');
  res.json(st.classId ? await timetableOf(st.classId) : []);
});

parentRouter.get('/children/:id/attendance', async (req, res) => {
  const st = await assertStudentAccess(me(req), parse(zId, req.params.id));
  await assertModule(st.schoolId, 'attendance');
  const rows = await db.select().from(attendance).where(eq(attendance.studentId, st.id)).orderBy(desc(attendance.date)).limit(300);
  res.json({
    items: rows,
    summary: {
      absences: rows.filter((r) => r.type === 'ABSENCE').length,
      lates: rows.filter((r) => r.type === 'RETARD').length,
      toJustify: rows.filter((r) => r.type === 'ABSENCE' && (r.justificationStatus === 'NONE' || r.justificationStatus === 'REJECTED')).length,
    },
  });
});

parentRouter.get('/children/:id/fees', async (req, res) => {
  const st = await assertStudentAccess(me(req), parse(zId, req.params.id));
  await assertModule(st.schoolId, 'fees');
  res.json(await studentBalance(st.id));
});

parentRouter.get('/children/:id/announcements', async (req, res) => {
  const st = await assertStudentAccess(me(req), parse(zId, req.params.id));
  res.json(await announcementsForParent(me(req).id, st.id));
});

/** Espace élève : progression de l'enfant (si l'établissement partage les résultats avec les familles). */
parentRouter.get('/children/:id/learning', async (req, res) => {
  const st = await assertStudentAccess(me(req), parse(zId, req.params.id));
  await assertModule(st.schoolId, 'studentSpace');
  const [school] = await db.select().from(schools).where(eq(schools.id, st.schoolId));
  const space = spaceSettings(school.settings);
  if (!space.shareWithParents) throw forbidden('L’établissement ne partage pas les résultats de l’espace élève');
  const [acc] = await db.select({ lastLoginAt: schema.users.lastLoginAt }).from(schema.users).where(and(eq(schema.users.studentId, st.id), eq(schema.users.role, 'STUDENT')));
  const atts = await db.select({ a: schema.quizAttempts, q: schema.quizzes, s: subjects }).from(schema.quizAttempts).innerJoin(schema.quizzes, eq(schema.quizzes.id, schema.quizAttempts.quizId))
    .innerJoin(classSubjects, eq(classSubjects.id, schema.quizzes.classSubjectId)).innerJoin(subjects, eq(subjects.id, classSubjects.subjectId))
    .where(and(eq(schema.quizAttempts.studentId, st.id), sql`${schema.quizAttempts.submittedAt} IS NOT NULL`)).orderBy(desc(schema.quizAttempts.submittedAt)).limit(20);
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(schema.lessonProgress).where(eq(schema.lessonProgress.studentId, st.id));
  res.json({ label: space.label, hasAccount: !!acc, lastLoginAt: acc?.lastLoginAt ?? null, lessonsDone: n,
    recent: atts.map((r) => ({ title: r.q.title, subject: r.s.name, color: r.s.color, percent: r.a.maxScore ? Math.round((r.a.score! / r.a.maxScore) * 100) : 0, at: r.a.submittedAt })) });
});
