/** Durcissement : SSRF des URL de passerelles, bac à sable en production, pages de paiement, copies hors délai. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { runMigrations } from '../src/db/migrate.js';
import { seedDatabase } from '../src/db/seed.js';
import { adminPool, appPool } from '../src/db/index.js';
import { config } from '../src/config.js';
import { assertSafeUrl, BlockedUrlError } from '../src/lib/netguard.js';
import { safeCheckoutUrl } from '../src/lib/payments/service.js';

const app = createApp();
const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
const login = async (i: string, p: string) => (await request(app).post('/api/auth/login').send({ identifier: i, password: p })).body.accessToken as string;
let dir: string, parent: string, student: string, childA: string, mathCs: string;

beforeAll(async () => {
  await runMigrations();
  await seedDatabase({ quiet: true });
  dir = await login('direction@lycee-excellence.ml', 'Direction@2026');
  parent = await login('+22376123456', 'Parent@2026');
  student = await login('moussa.traore', 'Eleve@2026');
  const kids = (await request(app).get('/api/parent/children').set(auth(parent))).body as { id: string; firstName: string }[];
  childA = kids.find((k) => k.firstName === 'Moussa')!.id;
  mathCs = (await adminPool.query(`SELECT cs.id FROM class_subjects cs JOIN subjects s ON s.id = cs.subject_id JOIN students st ON st.class_id = cs.class_id WHERE st.id = $1 AND s.code = 'MATH'`, [childA])).rows[0].id;
});
afterAll(async () => { await appPool.end(); await adminPool.end(); });

describe('SSRF', () => {
  it('refuse les adresses internes, privées et les schémas dangereux', async () => {
    for (const u of ['http://127.0.0.1:5432/', 'http://169.254.169.254/latest/meta-data', 'http://10.0.0.5/', 'http://db:5432/', 'http://[::1]/', 'file:///etc/passwd', 'http://user:pw@example.com/', 'http://localhost/'])
      await expect(assertSafeUrl(u)).rejects.toBeInstanceOf(BlockedUrlError);
    await expect(assertSafeUrl('https://8.8.8.8/')).resolves.toBeUndefined();
  });
  it('une passerelle « générique » pointant vers le réseau interne échoue sans requête', async () => {
    const g = await request(app).post('/api/payments-online/gateways').set(auth(dir)).send({ connector: 'GENERIC_HTTP', label: 'Piège', settings: { position: 0, methods: ['MOOV_MONEY'],
      options: { createUrl: 'http://127.0.0.1:4000/api/health', statusUrl: 'http://127.0.0.1:4000/api/health' } } }).expect(201);
    const t = await request(app).post(`/api/payments-online/gateways/${g.body.id}/test`).set(auth(dir)).expect(200);
    expect(t.body.ok).toBe(false);
    expect(t.body.message).toMatch(/refusée/);
    const r = await request(app).post(`/api/parent/children/${childA}/pay`).set(auth(parent)).send({ gatewayId: g.body.id, method: 'MOOV_MONEY', amount: 1000 }).expect(200);
    expect(r.body.status).toBe('FAILED');
    await request(app).put('/api/channels/SIGNAL').set(auth(dir)).send({ config: { url: 'http://192.168.1.20:8080', number: '+22370000000' } }).expect(200);
    const s = await request(app).post('/api/channels/SIGNAL/test').set(auth(dir)).send({}).expect(200);
    expect(s.body.message).toMatch(/refusée/); // adresse du réseau local : admise seulement sur une instance locale
  });
});

describe('Paiement : bac à sable et page de paiement', () => {
  it('le simulateur n’est pas proposé aux familles quand le bac à sable est désactivé (production)', async () => {
    const before = await request(app).get(`/api/parent/children/${childA}/pay-options`).set(auth(parent)).expect(200);
    expect(before.body.methods.some((m: { connector: string }) => m.connector === 'SIMULATOR')).toBe(true);
    (config as { paymentSandboxForFamilies: boolean }).paymentSandboxForFamilies = false;
    try {
      const after = await request(app).get(`/api/parent/children/${childA}/pay-options`).set(auth(parent)).expect(200);
      expect(after.body.methods.some((m: { connector: string }) => m.connector === 'SIMULATOR')).toBe(false);
      const gw = before.body.methods.find((m: { connector: string }) => m.connector === 'SIMULATOR');
      await request(app).post(`/api/parent/children/${childA}/pay`).set(auth(parent)).send({ gatewayId: gw.gatewayId, method: gw.method, amount: 1000 }).expect(400);
      // L'administration garde l'aperçu pour ses essais
      const p = await request(app).get('/api/payments-online/preview').set(auth(dir)).expect(200);
      expect(p.body.some((m: { connector: string }) => m.connector === 'SIMULATOR')).toBe(true);
    } finally { (config as { paymentSandboxForFamilies: boolean }).paymentSandboxForFamilies = true; }
  });
  it('n’ouvre jamais une page de paiement javascript: ou data:', () => {
    expect(safeCheckoutUrl('javascript:alert(1)', 'sandbox')).toBe(false);
    expect(safeCheckoutUrl('data:text/html,x', 'live')).toBe(false);
    expect(safeCheckoutUrl('//evil.example/x', 'live')).toBe(false);
    expect(safeCheckoutUrl('http://pay.example/x', 'live')).toBe(false);
    expect(safeCheckoutUrl('https://pay.wave.com/c/1', 'live')).toBe(true);
    expect(safeCheckoutUrl('/api/public/pay/simulator/KJ1', 'sandbox')).toBe(true);
  });
});

describe('Espace élève : copies hors délai', () => {
  it('après la durée limite, seules les réponses enregistrées à temps sont corrigées', async () => {
    const q = await request(app).post('/api/learning/quizzes').set(auth(dir)).send({ classSubjectId: mathCs, title: 'Chrono', settings: { timeLimitMin: 1, maxAttempts: 1, showCorrection: 'IMMEDIATE' } }).expect(201);
    await request(app).put(`/api/learning/quizzes/${q.body.id}/questions`).set(auth(dir)).send([{ type: 'TRUE_FALSE', prompt: '1 + 1 = 2', answer: true }]).expect(200);
    await request(app).patch(`/api/learning/quizzes/${q.body.id}`).set(auth(dir)).send({ status: 'PUBLISHED' }).expect(200);
    const a = await request(app).post(`/api/student/quizzes/${q.body.id}/attempts`).set(auth(student)).expect(201);
    await adminPool.query("UPDATE quiz_attempts SET started_at = now() - interval '10 minutes' WHERE id = $1", [a.body.attemptId]);
    await request(app).patch(`/api/student/attempts/${a.body.attemptId}`).set(auth(student)).send({ answers: { [a.body.questions[0].id]: true } }).expect(400);
    const r = await request(app).post(`/api/student/attempts/${a.body.attemptId}/submit`).set(auth(student)).send({ answers: { [a.body.questions[0].id]: true } }).expect(200);
    expect(r.body.percent).toBe(0);
  });
});

describe('Audit OWASP 2025', () => {
  it('A01 : refuse de rattacher l’enseignant, la matière ou l’année d’une autre école', async () => {
    const q = (s: string, a: unknown[] = []) => adminPool.query(s, a).then((r) => r.rows);
    const [a] = await q("SELECT id FROM schools WHERE slug LIKE '%excellence%'");
    const [b] = await q("SELECT id FROM schools WHERE slug LIKE '%etoiles%'");
    const [teacherB] = await q("SELECT id FROM users WHERE role = 'TEACHER' AND school_id = $1 LIMIT 1", [b.id]);
    const [subjectB] = await q('SELECT id FROM subjects WHERE school_id = $1 LIMIT 1', [b.id]);
    const [yearB] = await q('SELECT id FROM academic_years WHERE school_id = $1 LIMIT 1', [b.id]);
    const [cs] = await q('SELECT cs.id, cs.class_id, cs.teacher_id FROM class_subjects cs WHERE cs.school_id = $1 LIMIT 1', [a.id]);
    await request(app).patch(`/api/class-subjects/${cs.id}`).set(auth(dir)).send({ teacherId: teacherB.id }).expect(403);
    await request(app).post(`/api/classes/${cs.class_id}/subjects`).set(auth(dir)).send({ subjectId: subjectB.id }).expect(403);
    await request(app).post('/api/fees/items').set(auth(dir)).send({ label: 'Piège', amount: 1000, dueDate: '2027-01-15', yearId: yearB.id }).expect((r) => { expect([400, 403]).toContain(r.status); });
    const [after] = await q('SELECT teacher_id FROM class_subjects WHERE id = $1', [cs.id]);
    expect(after.teacher_id).toBe(cs.teacher_id);
    // Même école : toujours possible
    await request(app).patch(`/api/class-subjects/${cs.id}`).set(auth(dir)).send({ teacherId: cs.teacher_id }).expect(200);
  });

  it('A07 : un compte bloqué répond comme un mot de passe faux (pas d’énumération)', async () => {
    const id = '+22370000001';
    try {
      for (let i = 0; i < 5; i++) await request(app).post('/api/auth/login').send({ identifier: id, password: 'mauvais-mdp-1' }).expect(401);
      const locked = await request(app).post('/api/auth/login').send({ identifier: id, password: 'Prof@2026' });
      const unknown = await request(app).post('/api/auth/login').send({ identifier: '+22379999999', password: 'Prof@2026' });
      expect(locked.status).toBe(401);
      expect(locked.body.error).toBe(unknown.body.error);
    } finally { await adminPool.query('UPDATE users SET failed_logins = 0, locked_until = NULL WHERE phone = $1', [id]); }
  });

  it('A07 : un jeton de rafraîchissement ne sert qu’une fois, même en requêtes simultanées', async () => {
    const s = (await request(app).post('/api/auth/login').send({ identifier: '+22376123456', password: 'Parent@2026' })).body;
    const rs = await Promise.all([1, 2, 3].map(() => request(app).post('/api/auth/refresh').send({ refreshToken: s.refreshToken })));
    expect(rs.filter((r) => r.status === 200)).toHaveLength(1);
  });

  it('A06 : au plus 3 codes de réinitialisation par heure et par compte (pas de bombardement de SMS)', async () => {
    const [u] = (await adminPool.query("SELECT id FROM users WHERE phone = '+22376123456'")).rows;
    await adminPool.query('DELETE FROM password_resets WHERE user_id = $1', [u.id]);
    for (const ident of ['+22376123456', '+223 76 12 34 56', '+223-76-12-34-56', '+223.76.12.34.56', '+22376123456'])
      await request(app).post('/api/auth/forgot-password').send({ identifier: ident }).expect(200);
    const n = (await adminPool.query('SELECT count(*)::int AS n FROM password_resets WHERE user_id = $1', [u.id])).rows[0].n;
    expect(n).toBe(3);
    await adminPool.query('DELETE FROM password_resets WHERE user_id = $1', [u.id]);
  });
});
