import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { runMigrations } from '../src/db/migrate.js';
import { seedDatabase } from '../src/db/seed.js';
import { adminDb as db, adminPool, appPool as pool, schema } from '../src/db/index.js';
import { and, eq } from 'drizzle-orm';

const app = createApp();
const login = async (identifier: string, password: string) => {
  const r = await request(app).post('/api/auth/login').send({ identifier, password });
  expect(r.status).toBe(200);
  return r.body.accessToken as string;
};
const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

let parent: string, admin: string, teacher: string, superAdmin: string;

beforeAll(async () => {
  await runMigrations();
  await seedDatabase({ quiet: true });
  parent = await login('+22376123456', 'Parent@2026');
  admin = await login('direction@lycee-excellence.ml', 'Direction@2026');
  teacher = await login('+22370000001', 'Prof@2026');
  superAdmin = await login('admin@kalanje.com', 'Admin@2026');
});
afterAll(async () => { await pool.end(); await adminPool.end(); });

describe('Authentification', () => {
  it('refuse un mauvais mot de passe et bloque après 5 échecs', async () => {
    for (let i = 0; i < 5; i++) await request(app).post('/api/auth/login').send({ identifier: 'direction@cs-etoiles.ml', password: 'faux' });
    // Bloqué : même le bon mot de passe est refusé, avec la réponse d'un mot de passe faux (audit OWASP A07)
    const r = await request(app).post('/api/auth/login').send({ identifier: 'direction@cs-etoiles.ml', password: 'Direction@2026' });
    expect(r.status).toBe(401);
    expect(r.body.accessToken).toBeUndefined();
  });
  it('rafraîchit la session avec rotation du jeton', async () => {
    const l = await request(app).post('/api/auth/login').send({ identifier: '+22376123456', password: 'Parent@2026' });
    const r1 = await request(app).post('/api/auth/refresh').send({ refreshToken: l.body.refreshToken });
    expect(r1.status).toBe(200);
    const r2 = await request(app).post('/api/auth/refresh').send({ refreshToken: l.body.refreshToken });
    expect(r2.status).toBe(401);
    // Réutilisation détectée : toutes les sessions du compte sont coupées, y compris les jetons d'accès en cours
    expect((await request(app).get('/api/parent/children').set(auth(parent))).status).toBe(401);
    expect((await request(app).post('/api/auth/refresh').send({ refreshToken: r1.body.refreshToken })).status).toBe(401);
    parent = await login('+22376123456', 'Parent@2026');
  });
  it('réinitialise le mot de passe par code OTP', async () => {
    const f = await request(app).post('/api/auth/forgot-password').send({ identifier: '+22366123456' });
    const code = f.headers['x-test-code'];
    expect(code).toHaveLength(6);
    const r = await request(app).post('/api/auth/reset-password').send({ identifier: '+22366123456', code, newPassword: 'Nouveau@2026' });
    expect(r.status).toBe(200);
    await login('+22366123456', 'Nouveau@2026');
  });
});

describe('Parent multi-enfants', () => {
  it('voit ses 3 enfants dans 2 établissements', async () => {
    const r = await request(app).get('/api/parent/children').set(auth(parent));
    expect(r.body).toHaveLength(3);
    expect(new Set(r.body.map((c: { school: { id: string } }) => c.school.id)).size).toBe(2);
  });
  it('tableau de bord consolidé avec moyenne, devoirs, frais et alertes', async () => {
    const r = await request(app).get('/api/parent/dashboard').set(auth(parent));
    expect(r.body.children).toHaveLength(3);
    for (const c of r.body.children) {
      expect(c.generalAverage).toBeTypeOf('number');
      expect(c.fees.totalDue).toBeGreaterThan(0);
    }
  });
  it('ne peut pas consulter un élève non rattaché (403)', async () => {
    const [other] = await db.select().from(schema.students).where(eq(schema.students.lastName, 'COULIBALY')).limit(1);
    const r = await request(app).get(`/api/parent/children/${other.id}/fees`).set(auth(parent));
    expect(r.status).toBe(403);
  });
  it('n’accède pas aux routes d’administration', async () => {
    expect((await request(app).get('/api/students').set(auth(parent))).status).toBe(403);
    expect((await request(app).get('/api/admin/stats/overview').set(auth(parent))).status).toBe(403);
  });
  it('consulte l’historique de l’année précédente', async () => {
    const kids = (await request(app).get('/api/parent/children').set(auth(parent))).body;
    const d = (await request(app).get(`/api/parent/children/${kids[0].id}`).set(auth(parent))).body;
    const prev = d.years.find((y: { label: string }) => y.label === '2025-2026');
    const g = await request(app).get(`/api/parent/children/${kids[0].id}/grades`).query({ periodId: prev.periods[0].id }).set(auth(parent));
    expect(g.body.generalAverage).toBeTypeOf('number');
  });
});

describe('Notes : saisie, publication, calcul, audit', () => {
  it('l’enseignant crée une évaluation, saisit, publie ; le parent est notifié ; la modification est auditée', async () => {
    const teaching = (await request(app).get('/api/teaching').set(auth(teacher))).body;
    const cs = teaching.find((t: { className: string }) => t.className === '6e A');
    const years = (await request(app).get('/api/years').set(auth(teacher))).body;
    const period = years.find((y: { isCurrent: boolean }) => y.isCurrent).periods[0];
    const a = await request(app).post('/api/assessments').set(auth(teacher))
      .send({ classSubjectId: cs.id, periodId: period.id, title: 'Test calcul', date: '2026-12-08', maxScore: 10, weight: 1 });
    expect(a.status).toBe(201);
    const sheet = (await request(app).get(`/api/assessments/${a.body.id}/grades`).set(auth(teacher))).body;
    const awa = sheet.rows.find((r: { firstName: string; lastName: string }) => r.firstName === 'Awa' && r.lastName === 'TRAORÉ');
    expect((await request(app).put(`/api/assessments/${a.body.id}/grades`).set(auth(teacher)).send([{ studentId: awa.studentId, score: 11 }])).status).toBe(400);
    await request(app).put(`/api/assessments/${a.body.id}/grades`).set(auth(teacher)).send([{ studentId: awa.studentId, score: 8 }]).expect(200);
    await request(app).post(`/api/assessments/${a.body.id}/publish`).set(auth(teacher)).expect(200);
    const notifs = (await request(app).get('/api/notifications').set(auth(parent))).body;
    expect(notifs.items.some((n: { title: string; body: string }) => n.title.includes('Awa') && n.body.includes('Test calcul'))).toBe(true);
    await request(app).put(`/api/assessments/${a.body.id}/grades`).set(auth(teacher)).send([{ studentId: awa.studentId, score: 9 }]).expect(200);
    const logs = (await request(app).get('/api/admin/audit').query({ action: 'GRADE_CHANGE' }).set(auth(admin))).body;
    expect(logs[0].before.score).toBe(8);
    expect(logs[0].after.score).toBe(9);
  });

  it('un enseignant ne peut pas noter une matière qui n’est pas la sienne', async () => {
    const [cs] = await db.select().from(schema.classSubjects).innerJoin(schema.subjects, eq(schema.subjects.id, schema.classSubjects.subjectId))
      .where(eq(schema.subjects.code, 'FR')).limit(1);
    const [p] = await db.select().from(schema.periods).limit(1);
    const r = await request(app).post('/api/assessments').set(auth(teacher)).send({ classSubjectId: cs.class_subjects.id, periodId: p.id, title: 'Intrus', date: '2026-12-01' });
    expect(r.status).toBe(403);
  });

  it('la moyenne générale est la moyenne pondérée par les coefficients', async () => {
    const kids = (await request(app).get('/api/parent/children').set(auth(parent))).body;
    const d = (await request(app).get(`/api/parent/children/${kids[0].id}`).set(auth(parent))).body;
    const g = (await request(app).get(`/api/parent/children/${kids[0].id}/grades`).query({ periodId: d.currentPeriodId }).set(auth(parent))).body;
    const subs = g.subjects.filter((s: { average: number | null }) => s.average !== null);
    const expected = subs.reduce((s: number, x: { average: number; coefficient: number }) => s + x.average * x.coefficient, 0) / subs.reduce((s: number, x: { coefficient: number }) => s + x.coefficient, 0);
    expect(g.generalAverage).toBeCloseTo(expected, 1);
  });

  it('génère le bulletin PDF', async () => {
    const kids = (await request(app).get('/api/parent/children').set(auth(parent))).body;
    const d = (await request(app).get(`/api/parent/children/${kids[0].id}`).set(auth(parent))).body;
    const r = await request(app).get(`/api/students/${kids[0].id}/report-card.pdf`).query({ periodId: d.currentPeriodId }).set(auth(parent));
    expect(r.status).toBe(200);
    expect(r.headers['content-type']).toBe('application/pdf');
  });
});

describe('Vie scolaire, messagerie, paiements', () => {
  it('appel → notification parent → justification → validation', async () => {
    const classes = (await request(app).get('/api/classes').set(auth(admin))).body;
    const c6a = classes.find((c: { name: string }) => c.name === '6e A');
    const detail = (await request(app).get(`/api/classes/${c6a.id}`).set(auth(admin))).body;
    const awa = detail.students.find((s: { firstName: string; lastName: string }) => s.firstName === 'Awa' && s.lastName === 'TRAORÉ');
    await request(app).post('/api/attendance/roll-call').set(auth(teacher)).send({ classId: c6a.id, date: '2026-12-09', session: 'Test', entries: [{ studentId: awa.id, type: 'ABSENCE' }] }).expect(201);
    const att = (await request(app).get(`/api/parent/children/${awa.id}/attendance`).set(auth(parent))).body;
    const rec = att.items.find((a: { session: string }) => a.session === 'Test');
    await request(app).post(`/api/attendance/${rec.id}/justify`).set(auth(parent)).send({ reason: 'Paludisme, certificat médical' }).expect(200);
    const v = await request(app).patch(`/api/attendance/${rec.id}/justification`).set(auth(admin)).send({ status: 'ACCEPTED' });
    expect(v.body.justificationStatus).toBe('ACCEPTED');
  });

  it('le parent écrit à l’enseignant de son enfant', async () => {
    const kids = (await request(app).get('/api/parent/children').set(auth(parent))).body;
    const awa = kids.find((k: { firstName: string }) => k.firstName === 'Awa');
    const contacts = (await request(app).get('/api/conversations/contacts').query({ studentId: awa.id }).set(auth(parent))).body;
    expect(contacts.length).toBeGreaterThan(1);
    const c = await request(app).post('/api/conversations').set(auth(parent)).send({ studentId: awa.id, staffId: contacts[0].id, subject: 'Question', body: 'Bonjour' });
    expect(c.status).toBe(201);
  });

  it('enregistre un paiement, met à jour le solde et produit un reçu', async () => {
    const kids = (await request(app).get('/api/parent/children').set(auth(parent))).body;
    const moussa = kids.find((k: { firstName: string }) => k.firstName === 'Moussa');
    const before = (await request(app).get(`/api/fees/students/${moussa.id}`).set(auth(admin))).body;
    const p = await request(app).post('/api/payments').set(auth(admin)).send({ studentId: moussa.id, amount: 50000, method: 'MOBILE_MONEY', reference: 'OM123' });
    expect(p.status).toBe(201);
    expect(p.body.balance).toBe(before.balance - 50000);
    const r = await request(app).get(`/api/payments/${p.body.id}/receipt.pdf`).set(auth(parent));
    expect(r.headers['content-type']).toBe('application/pdf');
  });
});

describe('Administration', () => {
  it('importe des élèves par CSV et rattache la fratrie à un parent existant', async () => {
    const csv = 'matricule;nom;prenom;sexe;date_naissance;classe;parent_nom;parent_prenom;parent_telephone;lien\n'
      + 'LPE-IMP-1;TRAORÉ;Ibrahim;M;12/05/2014;6e B;TRAORÉ;Seydou;+22376123456;père\n'
      + 'LPE-IMP-2;KANTÉ;Nana;F;2014-02-01;6e B;KANTÉ;Bakary;+22379999999;pere\n'
      + 'LPE-IMP-3;X;Y;M;;Classe inconnue;;;;\n';
    const r = await request(app).post('/api/students/import').set(auth(admin)).send({ csv });
    expect(r.body.created).toBe(2);
    expect(r.body.parentsCreated).toBe(1);
    expect(r.body.errors).toHaveLength(1);
    const kids = (await request(app).get('/api/parent/children').set(auth(parent))).body;
    expect(kids).toHaveLength(4);
  });

  it('cloisonne les établissements', async () => {
    const [b] = await db.select().from(schema.schools).where(eq(schema.schools.code, 'CSE'));
    const [stB] = await db.select().from(schema.students).where(and(eq(schema.students.schoolId, b.id))).limit(1);
    // La RLS masque totalement la ligne : 404, sans même révéler son existence
    expect((await request(app).get(`/api/students/${stB.id}`).set(auth(admin))).status).toBe(404);
    expect((await request(app).get('/api/schools').set(auth(admin))).status).toBe(403);
    const all = await request(app).get('/api/schools').set(auth(superAdmin));
    expect(all.body.length).toBeGreaterThanOrEqual(4);
    expect(all.body.find((s: { code: string; studentCount: number }) => s.code === 'LPE').studentCount).toBeGreaterThan(50);
  });

  it('fournit les indicateurs du tableau de bord', async () => {
    const r = await request(app).get('/api/admin/stats/overview').set(auth(admin));
    expect(r.body.students).toBeGreaterThan(50);
    expect(r.body.teachers).toBe(8);
  });
});
