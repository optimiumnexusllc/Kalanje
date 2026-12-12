import { and, asc, eq, inArray } from 'drizzle-orm';
import { db, schema } from '../db/index.js';
import { notFound } from './errors.js';

const { classes, periods, classSubjects, subjects, users, students, assessments, grades, reportComments, schools } = schema;

export const round2 = (n: number) => Math.round(n * 100) / 100;

export interface AssessmentLine {
  id: string; title: string; type: string; date: string; maxScore: number; weight: number;
  score: number | null; absent: boolean; comment: string | null;
}
export interface SubjectResult {
  classSubjectId: string; subjectName: string; subjectNameAr: string | null; subjectCode: string; color: string; coefficient: number;
  teacherName: string | null; average: number | null; classAverage: number | null; min: number | null; max: number | null;
  rank: number | null; assessments: AssessmentLine[]; comment: string | null;
}
export interface StudentReport {
  studentId: string; firstName: string; lastName: string; matricule: string;
  generalAverage: number | null; rank: number | null; generalComment: string | null; subjects: SubjectResult[];
}
export interface ClassReport {
  classId: string; className: string; level: string; periodId: string; periodName: string; yearId: string;
  /** Barème de l'établissement (/20 ou /10 selon le cycle). */
  scale: number;
  studentCount: number; classAverage: number | null; minAverage: number | null; maxAverage: number | null;
  students: StudentReport[];
}

/** Rang avec ex-aequo : [15, 12, 12, 10] → [1, 2, 2, 4]. */
function ranks(values: Map<string, number | null>): Map<string, number | null> {
  const sorted = [...values.entries()].filter(([, v]) => v !== null).sort((a, b) => (b[1] as number) - (a[1] as number));
  const out = new Map<string, number | null>([...values.keys()].map((k) => [k, null]));
  sorted.forEach(([k, v], i) => {
    const prev = i > 0 ? sorted[i - 1] : null;
    out.set(k, prev && prev[1] === v ? out.get(prev[0])! : i + 1);
  });
  return out;
}

const stats = (vals: (number | null)[]) => {
  const v = vals.filter((x): x is number => x !== null);
  if (!v.length) return { avg: null, min: null, max: null };
  return { avg: round2(v.reduce((a, b) => a + b, 0) / v.length), min: round2(Math.min(...v)), max: round2(Math.max(...v)) };
};

/**
 * Calcule les résultats d'une classe pour une période.
 * - Moyenne matière = Σ(note/barème × 20 × poids) / Σ poids, sur les évaluations publiées (absences exclues).
 * - Moyenne générale = Σ(moyenne matière × coefficient) / Σ coefficients des matières notées.
 */
export async function computeClassReport(classId: string, periodId: string, opts: { includeDrafts?: boolean; studentIds?: string[] } = {}): Promise<ClassReport> {
  const [cls] = await db.select().from(classes).where(eq(classes.id, classId));
  const [period] = await db.select().from(periods).where(eq(periods.id, periodId));
  if (!cls || !period) throw notFound('Classe ou période introuvable');
  const [school] = await db.select({ settings: schools.settings }).from(schools).where(eq(schools.id, cls.schoolId));
  const scale = school?.settings.gradeScale ?? 20;

  const csRows = await db.select({ cs: classSubjects, s: subjects, tFirst: users.firstName, tLast: users.lastName })
    .from(classSubjects).innerJoin(subjects, eq(subjects.id, classSubjects.subjectId))
    .leftJoin(users, eq(users.id, classSubjects.teacherId))
    .where(eq(classSubjects.classId, classId)).orderBy(asc(subjects.name));
  const csIds = csRows.map((r) => r.cs.id);

  const assessRows = csIds.length ? await db.select().from(assessments).where(and(
    inArray(assessments.classSubjectId, csIds), eq(assessments.periodId, periodId),
    ...(opts.includeDrafts ? [] : [eq(assessments.status, 'PUBLISHED' as const)]),
  )).orderBy(asc(assessments.date)) : [];
  const aIds = assessRows.map((a) => a.id);
  const gradeRows = aIds.length ? await db.select().from(grades).where(inArray(grades.assessmentId, aIds)) : [];

  // Élèves : ceux de la classe + ceux ayant des notes dans ces évaluations (historique après changement de classe)
  const gradedIds = new Set(gradeRows.map((g) => g.studentId));
  const classStudents = await db.select().from(students).where(eq(students.classId, classId));
  const extraIds = [...gradedIds].filter((id) => !classStudents.some((s) => s.id === id));
  const extra = extraIds.length ? await db.select().from(students).where(inArray(students.id, extraIds)) : [];
  const roster = [...classStudents.filter((s) => s.status === 'ACTIVE' || gradedIds.has(s.id)), ...extra]
    .sort((a, b) => a.lastName.localeCompare(b.lastName) || a.firstName.localeCompare(b.firstName));

  const rosterIds = roster.map((s) => s.id);
  const comments = rosterIds.length ? await db.select().from(reportComments).where(and(
    inArray(reportComments.studentId, rosterIds), eq(reportComments.periodId, periodId))) : [];

  const gradeKey = (a: string, s: string) => `${a}:${s}`;
  const gradeMap = new Map(gradeRows.map((g) => [gradeKey(g.assessmentId, g.studentId), g]));

  // Moyennes par élève et par matière
  const subjAvg = new Map<string, Map<string, number | null>>(); // csId -> studentId -> avg
  for (const { cs } of csRows) {
    const m = new Map<string, number | null>();
    const list = assessRows.filter((a) => a.classSubjectId === cs.id);
    for (const st of roster) {
      let sum = 0, w = 0;
      for (const a of list) {
        const g = gradeMap.get(gradeKey(a.id, st.id));
        if (!g || g.absent || g.score === null) continue;
        sum += (g.score / a.maxScore) * scale * a.weight;
        w += a.weight;
      }
      m.set(st.id, w > 0 ? round2(sum / w) : null);
    }
    subjAvg.set(cs.id, m);
  }

  const general = new Map<string, number | null>();
  for (const st of roster) {
    let sum = 0, c = 0;
    for (const { cs } of csRows) {
      const avg = subjAvg.get(cs.id)!.get(st.id);
      if (avg === null || avg === undefined) continue;
      sum += avg * cs.coefficient;
      c += cs.coefficient;
    }
    general.set(st.id, c > 0 ? round2(sum / c) : null);
  }
  const generalRanks = ranks(general);
  const subjRanks = new Map([...subjAvg.entries()].map(([k, v]) => [k, ranks(v)]));
  const subjStats = new Map([...subjAvg.entries()].map(([k, v]) => [k, stats([...v.values()])]));

  const wanted = opts.studentIds ? roster.filter((s) => opts.studentIds!.includes(s.id)) : roster;
  const reports: StudentReport[] = wanted.map((st) => ({
    studentId: st.id, firstName: st.firstName, lastName: st.lastName, matricule: st.matricule,
    generalAverage: general.get(st.id) ?? null,
    rank: generalRanks.get(st.id) ?? null,
    generalComment: comments.find((c) => c.studentId === st.id && !c.classSubjectId)?.comment ?? null,
    subjects: csRows.map(({ cs, s, tFirst, tLast }) => {
      const st2 = subjStats.get(cs.id)!;
      return {
        classSubjectId: cs.id, subjectName: s.name, subjectNameAr: s.nameAr ?? null, subjectCode: s.code, color: s.color, coefficient: cs.coefficient,
        teacherName: tLast ? `${tFirst} ${tLast}` : null,
        average: subjAvg.get(cs.id)!.get(st.id) ?? null,
        classAverage: st2.avg, min: st2.min, max: st2.max,
        rank: subjRanks.get(cs.id)!.get(st.id) ?? null,
        comment: comments.find((c) => c.studentId === st.id && c.classSubjectId === cs.id)?.comment ?? null,
        assessments: assessRows.filter((a) => a.classSubjectId === cs.id).map((a) => {
          const g = gradeMap.get(gradeKey(a.id, st.id));
          return {
            id: a.id, title: a.title, type: a.type, date: a.date, maxScore: a.maxScore, weight: a.weight,
            score: g?.score ?? null, absent: g?.absent ?? false, comment: g?.comment ?? null,
          };
        }),
      };
    }),
  }));

  const gs = stats([...general.values()]);
  return {
    classId: cls.id, className: cls.name, level: cls.level, periodId: period.id, periodName: period.name, yearId: period.yearId, scale,
    studentCount: roster.length, classAverage: gs.avg, minAverage: gs.min, maxAverage: gs.max, students: reports,
  };
}

/** Classe dans laquelle l'élève a été noté pour cette période (gère les changements de classe et l'historique). */
export async function classOfStudentForPeriod(studentId: string, periodId: string): Promise<string | null> {
  const [row] = await db.select({ classId: classSubjects.classId }).from(grades)
    .innerJoin(assessments, eq(assessments.id, grades.assessmentId))
    .innerJoin(classSubjects, eq(classSubjects.id, assessments.classSubjectId))
    .where(and(eq(grades.studentId, studentId), eq(assessments.periodId, periodId))).limit(1);
  if (row) return row.classId;
  const [st] = await db.select({ classId: students.classId }).from(students).where(eq(students.id, studentId));
  if (!st?.classId) return null;
  // Ne renvoyer la classe actuelle que si elle appartient à l'année de la période
  const [p] = await db.select().from(periods).where(eq(periods.id, periodId));
  const [c] = await db.select().from(classes).where(eq(classes.id, st.classId));
  return p && c && p.yearId === c.yearId ? c.id : null;
}

export async function computeStudentReport(studentId: string, periodId: string) {
  const classId = await classOfStudentForPeriod(studentId, periodId);
  if (!classId) return null;
  const rep = await computeClassReport(classId, periodId, { studentIds: [studentId] });
  return { ...rep, student: rep.students[0] ?? null };
}
