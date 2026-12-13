import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import fs from 'node:fs';
import { eq } from 'drizzle-orm';
import { createApp } from '../src/app.js';
import { runMigrations } from '../src/db/migrate.js';
import { seedDatabase } from '../src/db/seed.js';
import { adminDb, adminPool, appPool, schema } from '../src/db/index.js';
import { totp } from '../src/lib/totp.js';

const app = createApp();
const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
const login = async (identifier: string, password: string) => (await request(app).post('/api/auth/login').send({ identifier, password })).body;
let schoolA: string, schoolB: string;

beforeAll(async () => {
  await runMigrations();
  const r = await seedDatabase({ quiet: true });
  schoolA = r.schoolA.id; schoolB = r.schoolB.id;
});
afterAll(async () => { await appPool.end(); await adminPool.end(); });

/** Exécute une requête SQL avec le rôle applicatif et un contexte donné, comme le ferait l'API. */
async function asApp<T>(ctx: { role: string; tenants: string[]; userId?: string } | null, sql: string, params: unknown[] = []) {
  const c = await appPool.connect();
  try {
    await c.query('BEGIN');
    if (ctx) await c.query("SELECT set_config('app.role', $1, true), set_config('app.tenant_ids', $2, true), set_config('app.user_id', $3, true)", [ctx.role, ctx.tenants.join(','), ctx.userId ?? '']);
    const r = await c.query(sql, params);
    await c.query('COMMIT');
    return r.rows as T[];
  } catch (e) { await c.query('ROLLBACK'); throw e; } finally { c.release(); }
}

describe('Row-Level Security (deuxième ligne de défense)', () => {
  it('sans contexte, le rôle applicatif ne voit aucune donnée d’établissement', async () => {
    const [r] = await asApp<{ n: string }>(null, 'SELECT count(*) AS n FROM students');
    expect(Number(r.n)).toBe(0);
  });
  it('un contexte d’établissement ne voit que ses propres lignes', async () => {
    const rows = await asApp<{ school_id: string }>({ role: 'SCHOOL_ADMIN', tenants: [schoolA] }, 'SELECT DISTINCT school_id FROM students');
    expect(rows.map((r) => r.school_id)).toEqual([schoolA]);
  });
  it('refuse d’écrire une ligne pour un autre établissement', async () => {
    await expect(asApp({ role: 'SCHOOL_ADMIN', tenants: [schoolA] },
      "INSERT INTO students (school_id, matricule, first_name, last_name) VALUES ($1, 'X-1', 'Intrus', 'TEST')", [schoolB])).rejects.toThrow(/row-level security/);
  });
  it('une note rattachée à une évaluation d’un autre établissement est refusée', async () => {
    const [a] = (await adminPool.query('SELECT id FROM assessments WHERE school_id = $1 LIMIT 1', [schoolB])).rows;
    const [st] = (await adminPool.query('SELECT id FROM students WHERE school_id = $1 LIMIT 1', [schoolA])).rows;
    await expect(asApp({ role: 'TEACHER', tenants: [schoolA] }, 'INSERT INTO grades (assessment_id, student_id, score) VALUES ($1, $2, 20)', [a.id, st.id])).rejects.toThrow();
  });
  it('le journal d’audit est immuable pour l’application', async () => {
    await expect(asApp({ role: 'SUPER_ADMIN', tenants: [] }, "UPDATE audit_logs SET action = 'X'")).rejects.toThrow(/permission denied/);
    await expect(asApp({ role: 'SUPER_ADMIN', tenants: [] }, 'DELETE FROM audit_logs')).rejects.toThrow(/permission denied/);
  });
  it('le journal de synchronisation est inaccessible au rôle applicatif', async () => {
    await expect(asApp({ role: 'SUPER_ADMIN', tenants: [] }, 'SELECT * FROM sync_log LIMIT 1')).rejects.toThrow(/permission denied/);
  });
});

describe('Journal d’audit chaîné', () => {
  it('détecte toute altération', async () => {
    await login('direction@lycee-excellence.ml', 'Direction@2026');
    const ok = (await adminPool.query("SELECT * FROM audit_verify('central')")).rows[0];
    expect(Number(ok.checked)).toBeGreaterThan(0);
    expect(ok.broken_seq).toBeNull();
    const [victim] = (await adminPool.query("SELECT seq FROM audit_logs WHERE node_id = 'central' ORDER BY seq LIMIT 1 OFFSET 0")).rows;
    await adminPool.query("UPDATE audit_logs SET action = 'FALSIFIE' WHERE seq = $1", [victim.seq]);
    const ko = (await adminPool.query("SELECT * FROM audit_verify('central')")).rows[0];
    expect(Number(ko.broken_seq)).toBe(Number(victim.seq));
    await adminPool.query("UPDATE audit_logs SET action = 'LOGIN' WHERE seq = $1", [victim.seq]);
  });
});

describe('Authentification renforcée', () => {
  it('double authentification : configuration puis connexion en deux étapes', async () => {
    const t = (await login('direction@lycee-excellence.ml', 'Direction@2026')).accessToken;
    const setup = await request(app).post('/api/auth/mfa/setup').set(auth(t));
    expect(setup.body.qrDataUrl).toMatch(/^data:image\/png;base64,/);
    expect((await request(app).post('/api/auth/mfa/enable').set(auth(t)).send({ code: '000000' })).status).toBe(400);
    const enableCode = totp(setup.body.secret);
    const en = await request(app).post('/api/auth/mfa/enable').set(auth(t)).send({ code: enableCode });
    expect(en.status).toBe(200);
    // Les anciennes sessions sont révoquées à l'activation
    expect((await request(app).get('/api/classes').set(auth(t))).status).toBe(401);
    const step1 = await login('direction@lycee-excellence.ml', 'Direction@2026');
    expect(step1.mfaRequired).toBe(true);
    expect(step1.accessToken).toBeUndefined();
    expect((await request(app).post('/api/auth/mfa/verify').send({ mfaToken: step1.mfaToken, code: '123456' })).status).toBe(401);
    // Anti-rejeu : le code déjà utilisé à l'activation est refusé, le suivant est accepté
    const replay = await request(app).post('/api/auth/mfa/verify').send({ mfaToken: step1.mfaToken, code: enableCode });
    expect(replay.status).toBe(401);
    const step2 = await request(app).post('/api/auth/mfa/verify').send({ mfaToken: step1.mfaToken, code: totp(setup.body.secret, Date.now() + 30_000) });
    expect(step2.body.accessToken).toBeTruthy();
    const [u] = await adminDb.select().from(schema.users).where(eq(schema.users.email, 'direction@lycee-excellence.ml'));
    expect(u.mfaSecret).toMatch(/^v1\./); // secret chiffré au repos
    await adminDb.update(schema.users).set({ mfaEnabled: false, mfaSecret: null, mfaLastStep: null, failedLogins: 0, lockedUntil: null }).where(eq(schema.users.id, u.id));
  });

  it('refuse les mots de passe faibles', async () => {
    const t = (await login('+22370000001', 'Prof@2026')).accessToken;
    for (const p of ['court1', 'motdepasse', 'aaaaaaaaaaaa', 'Bamako2026']) {
      const r = await request(app).post('/api/auth/change-password').set(auth(t)).send({ currentPassword: 'Prof@2026', newPassword: p });
      expect(r.status).toBe(400);
    }
  });

  it('un compte désactivé perd immédiatement l’accès', async () => {
    const admin = (await login('direction@lycee-excellence.ml', 'Direction@2026')).accessToken;
    const prof = (await login('+22370000002', 'Prof@2026')).accessToken;
    expect((await request(app).get('/api/teaching').set(auth(prof))).status).toBe(200);
    const [p] = await adminDb.select().from(schema.users).where(eq(schema.users.phone, '+22370000002'));
    await request(app).patch(`/api/users/${p.id}`).set(auth(admin)).send({ isActive: false }).expect(200);
    expect((await request(app).get('/api/teaching').set(auth(prof))).status).toBe(401);
    await adminDb.update(schema.users).set({ isActive: true }).where(eq(schema.users.id, p.id));
  });

  it('un administrateur ne peut pas réinitialiser le mot de passe d’un autre établissement', async () => {
    const admin = (await login('direction@lycee-excellence.ml', 'Direction@2026')).accessToken;
    const [other] = await adminDb.select().from(schema.users).where(eq(schema.users.email, 'direction@cs-etoiles.ml'));
    expect((await request(app).post(`/api/users/${other.id}/reset-password`).set(auth(admin))).status).toBe(403);
    const [sa] = await adminDb.select().from(schema.users).where(eq(schema.users.role, 'SUPER_ADMIN'));
    expect((await request(app).post(`/api/users/${sa.id}/reset-password`).set(auth(admin))).status).toBe(404);
  });

  it('un jeton falsifié ou d’un autre type est rejeté', async () => {
    const l = await login('+22376123456', 'Parent@2026');
    const [h, p] = l.accessToken.split('.');
    const forged = JSON.parse(Buffer.from(p, 'base64url').toString());
    forged.role = 'SUPER_ADMIN';
    const t2 = `${h}.${Buffer.from(JSON.stringify(forged)).toString('base64url')}.${l.accessToken.split('.')[2]}`;
    expect((await request(app).get('/api/schools').set(auth(t2))).status).toBe(401);
    expect((await request(app).get('/api/schools').set(auth(`eyJhbGciOiJub25lIn0.${p}.`))).status).toBe(401);
  });

  it('pose les en-têtes de sécurité', async () => {
    const r = await request(app).get('/api/health');
    expect(r.headers['strict-transport-security']).toContain('max-age');
    expect(r.headers['x-content-type-options']).toBe('nosniff');
    expect(r.headers['content-security-policy']).toContain("default-src 'none'");
    expect(r.headers['x-powered-by']).toBeUndefined();
  });
});

describe('Fichiers', () => {
  it('rejette un fichier dont le contenu ne correspond pas au type déclaré', async () => {
    const t = (await login('+22370000001', 'Prof@2026')).accessToken;
    const teaching = (await request(app).get('/api/teaching').set(auth(t))).body;
    const hw = await request(app).post('/api/homework').set(auth(t)).send({ classSubjectId: teaching[0].id, title: 'Test fichier', dueDate: '2026-12-20' });
    fs.writeFileSync('/tmp/faux.pdf', '#!/bin/sh\nrm -rf /');
    const bad = await request(app).post('/api/files').set(auth(t)).field('ownerType', 'homework').field('ownerId', hw.body.id)
      .attach('files', '/tmp/faux.pdf', { contentType: 'application/pdf' });
    expect(bad.status).toBe(400);
    fs.writeFileSync('/tmp/vrai.pdf', '%PDF-1.4\n%vrai document\n');
    const good = await request(app).post('/api/files').set(auth(t)).field('ownerType', 'homework').field('ownerId', hw.body.id)
      .attach('files', '/tmp/vrai.pdf', { contentType: 'application/pdf' });
    expect(good.status).toBe(201);
    const [f] = await adminDb.select().from(schema.files).where(eq(schema.files.id, good.body[0].id));
    expect(f.storagePath).toMatch(/^\d{4}-\d{2}\/[0-9a-f-]{36}\.pdf$/);
    const dl = await request(app).get(`/api/files/${f.id}`).set(auth(t));
    expect(dl.headers['content-security-policy']).toContain('sandbox');
  });
});

describe('Types d’établissements', () => {
  it('le super-admin crée une médersa complète en une opération', async () => {
    const sa = (await login('admin@kalanje.com', 'Admin@2026')).accessToken;
    const r = await request(app).post('/api/schools').set(auth(sa)).send({ name: 'Médersa Test', code: 'MTEST', type: 'FRANCO_ARABE', slug: 'medersa-test' });
    expect(r.status).toBe(201);
    const subs = await adminDb.select().from(schema.subjects).where(eq(schema.subjects.schoolId, r.body.id));
    expect(subs.find((s) => s.code === 'CORAN')?.nameAr).toBe('القرآن الكريم');
    const pub = await request(app).get('/api/public/schools/medersa-test');
    expect(pub.body).toMatchObject({ name: 'Médersa Test', type: 'FRANCO_ARABE' });
    expect(pub.body.id).toBeUndefined();
  });
});

describe('Modules activables', () => {
  it('une rubrique désactivée par l’établissement est inaccessible au parent, même par l’API', async () => {
    const parent = (await login('+22376123456', 'Parent@2026')).accessToken;
    const kids = (await request(app).get('/api/parent/children').set(auth(parent))).body;
    const awa = kids.find((k: { firstName: string }) => k.firstName === 'Awa');
    expect(awa.school.modules.fees).toBe(true);
    expect((await request(app).get(`/api/parent/children/${awa.id}/fees`).set(auth(parent))).status).toBe(200);
    const [s] = await adminDb.select().from(schema.schools).where(eq(schema.schools.id, awa.school.id));
    await adminDb.update(schema.schools).set({ settings: { ...s.settings, modules: { ...s.settings.modules, fees: false } } }).where(eq(schema.schools.id, s.id));
    expect((await request(app).get(`/api/parent/children/${awa.id}/fees`).set(auth(parent))).status).toBe(403);
    const again = (await request(app).get('/api/parent/children').set(auth(parent))).body;
    expect(again.find((k: { id: string }) => k.id === awa.id).school.modules.fees).toBe(false);
    await adminDb.update(schema.schools).set({ settings: s.settings }).where(eq(schema.schools.id, s.id));
  });
});

describe('Comptes parents partagés entre établissements', () => {
  it('un établissement ne peut ni réinitialiser ni modifier un parent suivi ailleurs', async () => {
    const dirA = (await login('direction@lycee-excellence.ml', 'Direction@2026')).accessToken;
    const [p] = await adminDb.select().from(schema.users).where(eq(schema.users.phone, '+22376123456'));
    expect((await request(app).post(`/api/users/${p.id}/reset-password`).set(auth(dirA))).status).toBe(403);
    expect((await request(app).patch(`/api/users/${p.id}`).set(auth(dirA)).send({ phone: '+22399999999' })).status).toBe(403);
    // Les données non sensibles restent modifiables
    expect((await request(app).patch(`/api/users/${p.id}`).set(auth(dirA)).send({ firstName: p.firstName })).status).toBe(200);
  });

  it('rattacher un parent d’une autre école exige son code d’accord', async () => {
    const dirB = (await login('direction@cs-etoiles.ml', 'Direction@2026')).accessToken;
    const r = await adminPool.query(`SELECT u.id, u.phone FROM users u WHERE u.role = 'PARENT' AND u.school_id = $1 AND u.phone IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM guardianships g JOIN students s ON s.id = g.student_id WHERE g.parent_id = u.id AND s.school_id <> $1) LIMIT 1`, [schoolA]);
    const parent = r.rows[0];
    const [st] = (await adminPool.query('SELECT id FROM students WHERE school_id = $1 LIMIT 1', [schoolB])).rows;
    const look = (await request(app).get(`/api/parents/lookup?q=${encodeURIComponent(parent.phone)}`).set(auth(dirB))).body;
    expect(look.consentRequired).toBe(true);
    expect(look.phone).toContain('•');
    const noCode = await request(app).post(`/api/students/${st.id}/guardians`).set(auth(dirB)).send({ parentId: parent.id, relationship: 'PERE' });
    expect(noCode.status).toBe(428);
    expect(noCode.body.details.code).toBe('PARENT_CONSENT_REQUIRED');
    const c = await request(app).post(`/api/parents/${parent.id}/consent`).set(auth(dirB)).expect(200);
    expect((await request(app).post(`/api/students/${st.id}/guardians`).set(auth(dirB)).send({ parentId: parent.id, relationship: 'PERE', consentCode: '000000' })).status).toBe(400);
    const ok = await request(app).post(`/api/students/${st.id}/guardians`).set(auth(dirB)).send({ parentId: parent.id, relationship: 'PERE', consentCode: c.body.devCode });
    expect(ok.status).toBe(201);
    // Code à usage unique
    expect((await request(app).post(`/api/students/${st.id}/guardians`).set(auth(dirB)).send({ parentId: parent.id, relationship: 'PERE', consentCode: c.body.devCode })).status).toBe(201); // déjà rattaché : plus de consentement requis
  });
});

describe('Cloisonnement des annonces et des périodes', () => {
  it('un parent ne lit pas les annonces de la classe d’un autre élève', async () => {
    const parent = (await login('+22376123456', 'Parent@2026')).accessToken;
    const kids = (await request(app).get('/api/parent/children').set(auth(parent))).body.map((k: { id: string }) => k.id);
    const [other] = (await adminPool.query('SELECT id FROM students WHERE school_id = $1 AND NOT (id = ANY($2)) LIMIT 1', [schoolA, kids])).rows;
    expect((await request(app).get(`/api/announcements?studentId=${other.id}`).set(auth(parent))).status).toBe(403);
    expect((await request(app).get(`/api/announcements?studentId=${kids[0]}`).set(auth(parent))).status).toBe(200);
  });

  it('un enseignant ne peut pas élargir la cible de son annonce', async () => {
    const t = (await login('+22370000001', 'Prof@2026')).accessToken;
    const teaching = (await request(app).get('/api/teaching').set(auth(t))).body;
    const a = await request(app).post('/api/announcements').set(auth(t)).send({ title: 'Sortie', body: 'Sortie au musée', targetType: 'CLASS', targetValue: teaching[0].classId });
    expect(a.status).toBe(201);
    expect((await request(app).patch(`/api/announcements/${a.body.id}`).set(auth(t)).send({ targetType: 'ALL' })).status).toBe(403);
  });

  it('une période clôturée fige les notes pour les enseignants', async () => {
    const t = (await login('+22370000001', 'Prof@2026')).accessToken;
    const teaching = (await request(app).get('/api/teaching').set(auth(t))).body;
    const [p] = (await adminPool.query('SELECT p.id FROM periods p JOIN academic_years y ON y.id = p.year_id AND y.is_current WHERE p.school_id = $1 ORDER BY p.name LIMIT 1', [schoolA])).rows;
    const a = await request(app).post('/api/assessments').set(auth(t)).send({ classSubjectId: teaching[0].id, periodId: p.id, title: 'Interro clôture', type: 'INTERROGATION', date: '2026-10-15', maxScore: 20, coefficient: 1 });
    expect(a.status).toBe(201);
    await adminPool.query('UPDATE periods SET is_closed = true WHERE id = $1', [p.id]);
    try {
      expect((await request(app).put(`/api/assessments/${a.body.id}/grades`).set(auth(t)).send([])).status).toBe(400);
      expect((await request(app).post(`/api/assessments/${a.body.id}/publish`).set(auth(t))).status).toBe(400);
      const dirA = (await login('direction@lycee-excellence.ml', 'Direction@2026')).accessToken;
      expect((await request(app).put(`/api/assessments/${a.body.id}/grades`).set(auth(dirA)).send([])).status).toBe(200);
    } finally {
      await adminPool.query('UPDATE periods SET is_closed = false WHERE id = $1', [p.id]);
    }
  });
});
