/** Espace élève : comptes, cloisonnement, cours, exercices corrigés automatiquement, auto-évaluation, réglages. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { runMigrations } from '../src/db/migrate.js';
import { seedDatabase } from '../src/db/seed.js';
import { adminPool, appPool } from '../src/db/index.js';
import { correctionVisible, gradeQuestion, makeUsername, retainedScore } from '../src/lib/learning.js';

const app = createApp();
const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
const login = async (identifier: string, password: string) => (await request(app).post('/api/auth/login').send({ identifier, password })).body;
let dir: string, student: string, parent: string, teacher: string, schoolA: string, moussaId: string, mathCs: string, otherCs: string, quizId: string;

beforeAll(async () => {
  await runMigrations();
  const r = await seedDatabase({ quiet: true });
  schoolA = r.schoolA.id;
  dir = (await login('direction@lycee-excellence.ml', 'Direction@2026')).accessToken;
  parent = (await login('+22376123456', 'Parent@2026')).accessToken;
  teacher = (await login('+22370000001', 'Prof@2026')).accessToken;
  const s = await login('Moussa.Traore', 'Eleve@2026');
  expect(s.user.role).toBe('STUDENT');
  student = s.accessToken;
  moussaId = s.user.studentId;
  const q = async (sql: string, args: unknown[] = []) => (await adminPool.query(sql, args)).rows[0];
  mathCs = (await q(`SELECT cs.id FROM class_subjects cs JOIN subjects s ON s.id = cs.subject_id JOIN students st ON st.class_id = cs.class_id WHERE st.id = $1 AND s.code = 'MATH'`, [moussaId])).id;
  otherCs = (await q(`SELECT cs.id FROM class_subjects cs JOIN classes c ON c.id = cs.class_id JOIN subjects s ON s.id = cs.subject_id WHERE c.school_id = $1 AND c.name = '6e A' AND s.code = 'MATH'`, [schoolA])).id;
});
afterAll(async () => { await appPool.end(); await adminPool.end(); });

describe('Correction automatique', () => {
  it('note chaque type de question', () => {
    expect(gradeQuestion({ id: 'a', type: 'SINGLE', answer: 2, points: 1, choices: [] }, 2)).toBe(1);
    expect(gradeQuestion({ id: 'a', type: 'MULTIPLE', answer: [0, 2], points: 2, choices: [] }, [0])).toBe(1);
    expect(gradeQuestion({ id: 'a', type: 'MULTIPLE', answer: [0, 2], points: 2, choices: [] }, [0, 1])).toBe(0);
    expect(gradeQuestion({ id: 'a', type: 'TRUE_FALSE', answer: false, points: 1, choices: [] }, 'false')).toBe(1);
    expect(gradeQuestion({ id: 'a', type: 'NUMERIC', answer: { value: 22, tolerance: 0.1 }, points: 1, choices: [] }, '22,05')).toBe(1);
    expect(gradeQuestion({ id: 'a', type: 'SHORT_TEXT', answer: ['coefficient directeur'], points: 1, choices: [] }, ' Coéfficient  Directeur ')).toBe(1);
    expect(retainedScore([{ score: 1, maxScore: 2, submittedAt: new Date() }, { score: 2, maxScore: 2, submittedAt: new Date() }], 'AVERAGE')).toBe(75);
    expect(correctionVisible('AFTER_LAST_ATTEMPT', { attemptsUsed: 1, maxAttempts: 2, closed: false })).toBe(false);
    expect(makeUsername('PRENOM_NOM', { matricule: 'X', firstName: 'Aïssata', lastName: 'Koné' }, 'LPE')).toBe('aissata.kone.lpe');
    expect(makeUsername('MATRICULE', { matricule: 'LPE20260042', firstName: 'A', lastName: 'B' }, 'LPE')).toBe('lpe20260042');
    expect(makeUsername('MATRICULE', { matricule: '2026-042', firstName: 'A', lastName: 'B' }, 'CSE')).toBe('cse.2026-042');
  });
});

describe('Cloisonnement du compte élève', () => {
  it('n’accède ni à l’API du personnel ni à celle des parents', async () => {
    for (const p of ['/api/parent/children', '/api/students', '/api/classes', '/api/me/channels', '/api/learning/courses', `/api/students/${moussaId}/report-card.pdf`]) {
      await request(app).get(p).set(auth(student)).expect(403);
    }
    await request(app).post('/api/files').set(auth(student)).expect(403);
  });
  it('voit son profil et son tableau de bord', async () => {
    const me = await request(app).get('/api/student/me').set(auth(student)).expect(200);
    expect(me.body.firstName).toBe('Moussa');
    expect(me.body.space.label.space).toBe('Espace élève');
    const d = await request(app).get('/api/student/dashboard').set(auth(student)).expect(200);
    expect(d.body.lessonsDone).toBeGreaterThanOrEqual(4);
    expect(d.body.todo.some((t: { title: string }) => t.title.includes('Interrogation'))).toBe(true);
  });
});

describe('Cours', () => {
  it('liste les cours publiés de sa classe et suit la progression', async () => {
    const r = await request(app).get('/api/student/courses').set(auth(student)).expect(200);
    const math = r.body.find((c: { title: string }) => c.title === 'Fonctions affines');
    expect(math.lessons).toBe(3);
    expect(math.done).toBe(2);
    const c = await request(app).get(`/api/student/courses/${math.id}`).set(auth(student)).expect(200);
    const last = c.body.lessons.find((l: { done: boolean }) => !l.done);
    await request(app).post(`/api/student/lessons/${last.id}/complete`).set(auth(student)).send({}).expect(200);
    const again = await request(app).get('/api/student/courses').set(auth(student)).expect(200);
    expect(again.body.find((x: { id: string }) => x.id === math.id).progress).toBe(100);
  });
  it('un brouillon ou le cours d’une autre classe reste invisible', async () => {
    const draft = await request(app).post('/api/learning/courses').set(auth(dir)).send({ classSubjectId: mathCs, title: 'Statistiques (brouillon)' }).expect(201);
    await request(app).get(`/api/student/courses/${draft.body.id}`).set(auth(student)).expect(404);
    const other = await request(app).post('/api/learning/courses').set(auth(dir)).send({ classSubjectId: otherCs, title: 'Fractions', status: 'PUBLISHED' }).expect(201);
    await request(app).get(`/api/student/courses/${other.body.id}`).set(auth(student)).expect(404);
  });
});

describe('Exercices', () => {
  it('l’enseignant crée, valide et publie un exercice', async () => {
    const q = await request(app).post('/api/learning/quizzes').set(auth(dir)).send({ classSubjectId: mathCs, title: 'Équations', settings: { maxAttempts: 2, showCorrection: 'AFTER_LAST_ATTEMPT', shuffleQuestions: false } }).expect(201);
    quizId = q.body.id;
    await request(app).patch(`/api/learning/quizzes/${quizId}`).set(auth(dir)).send({ status: 'PUBLISHED' }).expect(400); // sans question
    await request(app).put(`/api/learning/quizzes/${quizId}/questions`).set(auth(dir)).send([{ type: 'SINGLE', prompt: 'x', choices: ['a', 'b'], answer: 5 }]).expect(400);
    const qs = await request(app).put(`/api/learning/quizzes/${quizId}/questions`).set(auth(dir)).send([
      { type: 'NUMERIC', prompt: '2x = 10, x = ?', answer: { value: 5 }, explanation: 'x = 10 / 2', competency: 'Équations' },
      { type: 'TRUE_FALSE', prompt: 'x = 3 est solution de x + 1 = 4', answer: true, competency: 'Équations' },
    ]).expect(200);
    expect(qs.body).toHaveLength(2);
    await request(app).patch(`/api/learning/quizzes/${quizId}`).set(auth(dir)).send({ status: 'PUBLISHED' }).expect(200);
    // Un enseignant ne modifie pas l'exercice d'une matière qui n'est pas la sienne
    const mine = (await adminPool.query('SELECT teacher_id FROM class_subjects WHERE id = $1', [mathCs])).rows[0].teacher_id;
    const tId = (await adminPool.query("SELECT id FROM users WHERE phone = '+22370000001'")).rows[0].id;
    if (mine !== tId) await request(app).patch(`/api/learning/quizzes/${quizId}`).set(auth(teacher)).send({ title: 'x' }).expect(403);
  });
  it('l’élève compose sans voir les réponses, puis reçoit sa note', async () => {
    const a = await request(app).post(`/api/student/quizzes/${quizId}/attempts`).set(auth(student)).expect(201);
    expect(a.body.questions[0].answer).toBeUndefined();
    expect(a.body.questions[0].explanation).toBeUndefined();
    // Reprise de la même tentative
    const again = await request(app).post(`/api/student/quizzes/${quizId}/attempts`).set(auth(student)).expect(200);
    expect(again.body.attemptId).toBe(a.body.attemptId);
    const [q1, q2] = a.body.questions;
    await request(app).patch(`/api/student/attempts/${a.body.attemptId}`).set(auth(student)).send({ answers: { [q1.id]: '5' } }).expect(200);
    const r = await request(app).post(`/api/student/attempts/${a.body.attemptId}/submit`).set(auth(student)).send({ answers: { [q1.id]: '5', [q2.id]: false } }).expect(200);
    expect(r.body.percent).toBe(50);
    expect(r.body.correctionShown).toBe(false); // corrigé après la dernière tentative
    expect(r.body.questions[0].answer).toBeUndefined();
    await request(app).post(`/api/student/attempts/${a.body.attemptId}/submit`).set(auth(student)).send({ answers: {} }).expect(400);
    const b = await request(app).post(`/api/student/quizzes/${quizId}/attempts`).set(auth(student)).expect(201);
    const done = await request(app).post(`/api/student/attempts/${b.body.attemptId}/submit`).set(auth(student))
      .send({ answers: Object.fromEntries(b.body.questions.map((q: { id: string; type: string }) => [q.id, q.type === 'NUMERIC' ? 5 : true])) }).expect(200);
    expect(done.body.percent).toBe(100);
    expect(done.body.correctionShown).toBe(true);
    expect(done.body.questions.find((q: { type: string }) => q.type === 'NUMERIC').explanation).toBe('x = 10 / 2');
    await request(app).post(`/api/student/quizzes/${quizId}/attempts`).set(auth(student)).expect(400); // tentatives épuisées
  });
  it('résultats de la classe et report dans le carnet de notes', async () => {
    const r = await request(app).get(`/api/learning/quizzes/${quizId}/results`).set(auth(dir)).expect(200);
    expect(r.body.students.find((s: { studentId: string }) => s.studentId === moussaId).percent).toBe(100);
    const period = (await adminPool.query(`SELECT p.id FROM periods p JOIN classes c ON c.year_id = p.year_id JOIN class_subjects cs ON cs.class_id = c.id WHERE cs.id = $1 AND NOT p.is_closed ORDER BY p.position DESC LIMIT 1`, [mathCs])).rows[0].id;
    const t = await request(app).post(`/api/learning/quizzes/${quizId}/to-assessment`).set(auth(dir)).send({ periodId: period }).expect(201);
    expect(t.body.graded).toBe(1);
    const g = await adminPool.query('SELECT score FROM grades WHERE assessment_id = $1 AND student_id = $2', [t.body.assessmentId, moussaId]);
    expect(Number(g.rows[0].score)).toBe(20);
  });
});

describe('Auto-évaluation et suivi des parents', () => {
  it('l’élève situe son niveau par compétence', async () => {
    const s = await request(app).get('/api/student/self-assessment').set(auth(student)).expect(200);
    const math = s.body.subjects.find((x: { code: string }) => x.code === 'MATH');
    expect(math.competencies.map((c: { name: string }) => c.name)).toContain('Fonctions affines');
    await request(app).post('/api/student/self-assessment').set(auth(student)).send({ classSubjectId: mathCs, competency: 'Équations', level: 4 }).expect(201);
    await request(app).post('/api/student/self-assessment').set(auth(student)).send({ classSubjectId: otherCs, competency: 'x', level: 2 }).expect(403);
    const t = await request(app).get(`/api/learning/self-assessments?classSubjectId=${mathCs}`).set(auth(dir)).expect(200);
    expect(t.body.some((r: { competency: string }) => r.competency === 'Équations')).toBe(true);
  });
  it('le parent suit la progression de son enfant', async () => {
    const r = await request(app).get(`/api/parent/children/${moussaId}/learning`).set(auth(parent)).expect(200);
    expect(r.body.hasAccount).toBe(true);
    expect(r.body.recent.length).toBeGreaterThan(0);
  });
});

describe('Comptes et réglages', () => {
  it('l’administration crée les accès élèves (mot de passe provisoire) et peut les suspendre', async () => {
    const st = (await adminPool.query("SELECT s.id FROM students s JOIN classes c ON c.id = s.class_id WHERE c.name = '6e A' AND c.school_id = $1 LIMIT 1", [schoolA])).rows[0].id;
    const r = await request(app).post('/api/student-accounts').set(auth(dir)).send({ studentIds: [st] }).expect(201);
    expect(r.body[0].password).toHaveLength(10);
    const l = await login(r.body[0].username, r.body[0].password);
    expect(l.user.mustChangePassword).toBe(true);
    const list = await request(app).get('/api/student-accounts').set(auth(dir)).expect(200);
    const acc = list.body.find((x: { studentId: string }) => x.studentId === st).account;
    await request(app).patch(`/api/student-accounts/${acc.id}`).set(auth(dir)).send({ isActive: false }).expect(200);
    await request(app).post('/api/auth/login').send({ identifier: r.body[0].username, password: r.body[0].password }).expect(403);
    await request(app).post('/api/student-accounts').set(auth(parent)).send({ studentIds: [st] }).expect(403);
  });
  it('rubriques et niveaux paramétrables par l’établissement', async () => {
    await request(app).patch(`/api/schools/${schoolA}`).set(auth(dir)).send({ settings: { studentSpace: { features: { courses: false } } } }).expect(200);
    await request(app).get('/api/student/courses').set(auth(student)).expect(403);
    await request(app).patch(`/api/schools/${schoolA}`).set(auth(dir)).send({ settings: { studentSpace: { levels: ['Terminale'] } } }).expect(200);
    await request(app).get('/api/student/me').set(auth(student)).expect(403);
    await request(app).patch(`/api/schools/${schoolA}`).set(auth(dir)).send({ settings: { studentSpace: { levels: [], features: { courses: true } }, modules: { studentSpace: false } } }).expect(200);
    await request(app).get('/api/student/me').set(auth(student)).expect(403);
    await request(app).patch(`/api/schools/${schoolA}`).set(auth(dir)).send({ settings: { modules: { studentSpace: true } } }).expect(200);
    await request(app).get('/api/student/me').set(auth(student)).expect(200);
  });
});
