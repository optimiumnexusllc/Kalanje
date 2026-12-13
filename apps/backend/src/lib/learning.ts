import crypto from 'node:crypto';
import type { QuestionType, QuizSettings, SchoolSettings, StudentSpaceSettings } from '../db/schema.js';

/*
 * Espace élève / étudiant / apprenant : réglages effectifs, correction automatique des exercices
 * et règles de visibilité des corrigés.
 */
export const DEFAULT_SPACE: Required<Omit<StudentSpaceSettings, 'accessHours' | 'audience'>> & Pick<StudentSpaceSettings, 'accessHours' | 'audience'> = {
  audience: undefined,
  features: { courses: true, exercises: true, selfAssessment: true, grades: true, timetable: true, homework: true, attendance: false, announcements: false, leaderboard: false, reportCard: false },
  levels: [],
  usernameFormat: 'MATRICULE',
  quizDefaults: { maxAttempts: 3, timeLimitMin: 0, showCorrection: 'AFTER_LAST_ATTEMPT', scoring: 'BEST', passPercent: 50, shuffleQuestions: true },
  selfScale: ['Je découvre', 'Je progresse', 'Je maîtrise', 'Je peux l’expliquer'],
  shareWithParents: true,
  accessHours: null,
  welcomeMessage: '',
};
export type SpaceFeature = keyof NonNullable<StudentSpaceSettings['features']>;

export function spaceSettings(s: SchoolSettings) {
  const p = s.studentSpace ?? {};
  const audience = p.audience ?? (/apprenant/i.test(s.labels?.student ?? '') ? 'APPRENANT' : /étudiant/i.test(s.labels?.student ?? '') ? 'ETUDIANT' : 'ELEVE');
  return {
    ...DEFAULT_SPACE, ...p, audience,
    features: { ...DEFAULT_SPACE.features, ...(p.features ?? {}) },
    quizDefaults: { ...DEFAULT_SPACE.quizDefaults, ...(p.quizDefaults ?? {}) },
    label: { ELEVE: { one: 'Élève', many: 'Élèves', space: 'Espace élève' }, ETUDIANT: { one: 'Étudiant', many: 'Étudiants', space: 'Espace étudiant' }, APPRENANT: { one: 'Apprenant', many: 'Apprenants', space: 'Espace apprenant' } }[audience],
    enabled: s.modules?.studentSpace !== false,
  };
}
export type Space = ReturnType<typeof spaceSettings>;

/** Plage horaire d'accès (heure de Bamako). */
export function withinHours(h: Space['accessHours'], now = new Date()) {
  if (!h?.from || !h?.to) return true;
  const t = now.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Bamako', hour12: false });
  return h.from <= h.to ? t >= h.from && t <= h.to : t >= h.from || t <= h.to;
}

export const quizSettings = (q: QuizSettings, space: Space): Required<Omit<QuizSettings, 'opensAt' | 'closesAt'>> & Pick<QuizSettings, 'opensAt' | 'closesAt'> => ({
  maxAttempts: space.quizDefaults.maxAttempts ?? 3, timeLimitMin: space.quizDefaults.timeLimitMin ?? 0, shuffleQuestions: space.quizDefaults.shuffleQuestions ?? true,
  showCorrection: space.quizDefaults.showCorrection ?? 'AFTER_LAST_ATTEMPT', scoring: space.quizDefaults.scoring ?? 'BEST', passPercent: space.quizDefaults.passPercent ?? 50,
  opensAt: null, closesAt: null, ...q,
});

/** Disponibilité d'un exercice pour un élève. */
export function availability(q: { status: string; settings: QuizSettings }, now = new Date()) {
  if (q.status === 'DRAFT') return { open: false, reason: 'Non publié' };
  if (q.settings.opensAt && new Date(q.settings.opensAt) > now) return { open: false, reason: `Ouvre le ${new Date(q.settings.opensAt).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Africa/Bamako' })}` };
  if (q.status === 'CLOSED' || (q.settings.closesAt && new Date(q.settings.closesAt) < now)) return { open: false, reason: 'Fermé', closed: true };
  return { open: true as const };
}

// ─── Correction automatique ───
const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
export interface QuestionLike { id: string; type: QuestionType; answer: unknown; points: number; choices: string[] }

/** Points obtenus à une question (0 … points). QCM multiple : crédit partiel, les mauvaises cases pénalisent. */
export function gradeQuestion(q: QuestionLike, given: unknown): number {
  if (given === undefined || given === null || given === '') return 0;
  switch (q.type) {
    case 'SINGLE': return Number(given) === Number(q.answer) ? q.points : 0;
    case 'TRUE_FALSE': return (given === true || given === 'true') === (q.answer === true) ? q.points : 0;
    case 'MULTIPLE': {
      const good = new Set((q.answer as number[]).map(Number));
      const picks = new Set((Array.isArray(given) ? given : []).map(Number));
      if (!good.size) return 0;
      let hit = 0, miss = 0;
      for (const p of picks) (good.has(p) ? hit++ : miss++);
      return Math.round(q.points * Math.max(0, (hit - miss) / good.size) * 100) / 100;
    }
    case 'NUMERIC': {
      const a = q.answer as { value: number; tolerance?: number };
      const v = Number(String(given).replace(',', '.').replace(/\s/g, ''));
      return Number.isFinite(v) && Math.abs(v - a.value) <= (a.tolerance ?? 0) + 1e-9 ? q.points : 0;
    }
    case 'SHORT_TEXT': {
      const accepted = (Array.isArray(q.answer) ? q.answer : [q.answer]).map((x) => norm(String(x)));
      return accepted.includes(norm(String(given))) ? q.points : 0;
    }
  }
  return 0;
}

export function gradeAttempt(questions: QuestionLike[], answers: Record<string, unknown>) {
  const details: Record<string, { correct: boolean; points: number }> = {};
  let score = 0, max = 0;
  for (const q of questions) {
    const p = gradeQuestion(q, answers[q.id]);
    details[q.id] = { correct: p >= q.points - 1e-9, points: p };
    score += p; max += q.points;
  }
  return { score: Math.round(score * 100) / 100, maxScore: max, details };
}

/** Le corrigé est-il visible pour cette tentative ? */
export function correctionVisible(mode: string, ctx: { attemptsUsed: number; maxAttempts: number; closed: boolean }) {
  switch (mode) {
    case 'IMMEDIATE': return true;
    case 'AFTER_LAST_ATTEMPT': return ctx.closed || (ctx.maxAttempts > 0 && ctx.attemptsUsed >= ctx.maxAttempts);
    case 'AFTER_CLOSE': return ctx.closed;
    default: return false;
  }
}

/** Note retenue selon la règle de l'exercice. */
export function retainedScore(attempts: { score: number | null; maxScore: number | null; submittedAt: Date | null }[], rule: string) {
  const done = attempts.filter((a) => a.submittedAt && a.score !== null && a.maxScore).map((a) => (a.score! / a.maxScore!) * 100);
  if (!done.length) return null;
  if (rule === 'LAST') return Math.round(done[done.length - 1]);
  if (rule === 'AVERAGE') return Math.round(done.reduce((s, x) => s + x, 0) / done.length);
  return Math.round(Math.max(...done));
}

/** Ordre aléatoire reproductible (mélange de Fisher-Yates). */
export function shuffle<T>(a: T[]) {
  const r = [...a];
  for (let i = r.length - 1; i > 0; i--) { const j = crypto.randomInt(i + 1); [r[i], r[j]] = [r[j], r[i]]; }
  return r;
}

/**
 * Identifiant de connexion d'un compte élève, unique sur toute la plateforme : il porte le code de
 * l'établissement. Une instance locale, qui ne voit que ses propres comptes, ne peut donc pas créer un
 * identifiant déjà pris par une autre école (ce qui bloquerait la synchronisation).
 */
export function makeUsername(fmt: string, st: { matricule: string; firstName: string; lastName: string }, schoolCode: string) {
  const code = norm(schoolCode).replace(/\s+/g, '');
  if (fmt === 'PRENOM_NOM') return `${norm(`${st.firstName}.${st.lastName}`).replace(/\s+/g, '.').slice(0, 40)}.${code}`;
  const m = st.matricule.toLowerCase().replace(/[^a-z0-9._-]/g, '');
  return m.startsWith(code) ? m : `${code}.${m}`;
}
