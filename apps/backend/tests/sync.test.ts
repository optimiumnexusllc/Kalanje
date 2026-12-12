/**
 * Synchronisation hybride de bout en bout, avec deux bases réelles :
 *  - le serveur central (base de test principale, API complète) ;
 *  - une instance locale (base kalanje_edge_test), qui fonctionne hors connexion puis se resynchronise.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import pg from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { createApp } from '../src/app.js';
import { runMigrations, migrationsFolder } from '../src/db/migrate.js';
import { seedDatabase } from '../src/db/seed.js';
import { adminPool, appPool } from '../src/db/index.js';
import { applyChanges, collectLocal, type Change } from '../src/lib/sync.js';
import { sha256 } from '../src/lib/tokens.js';

const app = createApp();
const EDGE_URL = process.env.TEST_EDGE_DATABASE_URL ?? 'postgres://kalanje:kalanje@localhost:5432/kalanje_edge_test';
let edge: pg.Pool;
let node: { id: string; schoolId: string };
const TOKEN = 'snk_test_' + 'x'.repeat(40);
const bearer = { Authorization: `Bearer ${TOKEN}` };
let pullCursor = 0;

async function pull() {
  for (;;) {
    const r = await request(app).get(`/api/sync/pull?after=${pullCursor}`).set(bearer);
    expect(r.status).toBe(200);
    await applyChanges(edge, r.body.changes as Change[]);
    pullCursor = r.body.cursor;
    if (!r.body.hasMore) break;
  }
}
let pushCursor = 0;
async function push() {
  const changes = await collectLocal(edge, node.id, pushCursor, 1000);
  const r = await request(app).post('/api/sync/push').set(bearer).send({ changes });
  if (changes.length) pushCursor = changes[changes.length - 1].seq;
  return r;
}
const one = async (p: pg.Pool, sql: string, params: unknown[] = []) => (await p.query(sql, params)).rows[0];

beforeAll(async () => {
  await runMigrations();
  const { schoolA } = await seedDatabase({ quiet: true });
  const n = await one(adminPool, "INSERT INTO sync_nodes (school_id, name, token_hash) VALUES ($1, 'Serveur de l’école', $2) RETURNING id, school_id", [schoolA.id, sha256(TOKEN)]);
  node = { id: n.id, schoolId: n.school_id };
  // Instance locale vierge, identifiée par son NODE_ID
  edge = new pg.Pool({ connectionString: EDGE_URL, options: `-c app.node_id=${node.id}` } as pg.PoolConfig);
  await edge.query('DROP SCHEMA IF EXISTS public CASCADE; DROP SCHEMA IF EXISTS drizzle CASCADE; CREATE SCHEMA public;');
  await migrate(drizzle(edge), { migrationsFolder });
}, 180_000);
afterAll(async () => { await edge.end(); await appPool.end(); await adminPool.end(); });

describe('Synchronisation instance locale ↔ serveur central', () => {
  it('refuse un jeton d’instance invalide', async () => {
    expect((await request(app).get('/api/sync/pull').set({ Authorization: 'Bearer snk_faux_jeton_0000000000000000000000000000' })).status).toBe(401);
  });

  it('amorçage : l’instance locale reçoit uniquement les données de son établissement', async () => {
    await pull();
    const c = await one(adminPool, 'SELECT count(*)::int AS n FROM students WHERE school_id = $1', [node.schoolId]);
    const e = await one(edge, 'SELECT count(*)::int AS n FROM students');
    expect(e.n).toBe(c.n);
    expect((await one(edge, 'SELECT count(*)::int AS n FROM students WHERE school_id <> $1', [node.schoolId])).n).toBe(0);
    expect((await one(edge, 'SELECT count(*)::int AS n FROM schools')).n).toBe(1);
    expect((await one(edge, "SELECT count(*)::int AS n FROM users WHERE role = 'SUPER_ADMIN'")).n).toBe(0);
    // Le parent de la fratrie multi-établissements est présent (rattaché à un élève de l'école)
    expect((await one(edge, "SELECT count(*)::int AS n FROM users WHERE phone = '+22376123456'")).n).toBe(1);
    expect((await one(edge, 'SELECT count(*)::int AS n FROM grades')).n).toBeGreaterThan(100);
  });

  it('travail hors connexion sur l’instance locale, puis envoi au central', async () => {
    const st = await one(edge, "SELECT id, class_id FROM students WHERE first_name = 'Awa' AND last_name = 'TRAORÉ'");
    await edge.query("INSERT INTO attendance (school_id, student_id, class_id, date, session, type) VALUES ($1, $2, $3, '2026-12-11', 'Hors-ligne', 'ABSENCE')",
      [node.schoolId, st.id, st.class_id]);
    const parent = await one(edge, "SELECT id FROM users WHERE phone = '+22376123456'");
    await edge.query("INSERT INTO notifications (school_id, user_id, student_id, type, title, body, sms) VALUES ($1, $2, $3, 'ATTENDANCE', 'Absence — Awa', 'Saisie hors connexion', true)",
      [node.schoolId, parent.id, st.id]);
    const r = await push();
    expect(r.status).toBe(200);
    expect(r.body.applied).toBeGreaterThanOrEqual(2);
    expect((await one(adminPool, "SELECT count(*)::int AS n FROM attendance WHERE session = 'Hors-ligne'")).n).toBe(1);
    // La notification saisie hors ligne attend son envoi (SMS) par le serveur central
    const n = await one(adminPool, "SELECT dispatched_at FROM notifications WHERE body = 'Saisie hors connexion'");
    expect(n.dispatched_at).toBeNull();
  });

  it('les changements du central redescendent vers l’instance locale', async () => {
    await adminPool.query("UPDATE students SET first_name = 'Awa Kadidia' WHERE first_name = 'Awa' AND last_name = 'TRAORÉ' AND school_id = $1", [node.schoolId]);
    await pull();
    expect((await one(edge, "SELECT count(*)::int AS n FROM students WHERE first_name = 'Awa Kadidia'")).n).toBe(1);
    // Pas d'écho : l'absence envoyée par l'instance locale ne lui revient pas en double
    expect((await one(edge, "SELECT count(*)::int AS n FROM attendance WHERE session = 'Hors-ligne'")).n).toBe(1);
  });

  it('conflit : la dernière modification l’emporte des deux côtés', async () => {
    const st = await one(edge, "SELECT id FROM students WHERE first_name = 'Awa Kadidia'");
    await adminPool.query("UPDATE students SET gender = 'M' WHERE id = $1", [st.id]); // modification centrale (plus ancienne)
    await new Promise((r) => setTimeout(r, 20));
    await edge.query("UPDATE students SET gender = 'F', last_name = 'TRAORÉ-DIALLO' WHERE id = $1", [st.id]); // modification locale (plus récente)
    await push();
    await pull();
    const c = await one(adminPool, 'SELECT last_name, gender FROM students WHERE id = $1', [st.id]);
    const e = await one(edge, 'SELECT last_name, gender FROM students WHERE id = $1', [st.id]);
    expect(c).toEqual({ last_name: 'TRAORÉ-DIALLO', gender: 'F' });
    expect(e).toEqual(c);
  });

  it('une instance locale ne peut pas écrire hors de son établissement', async () => {
    const other = await one(adminPool, 'SELECT id FROM schools WHERE id <> $1 LIMIT 1', [node.schoolId]);
    const forged: Change[] = [
      { seq: 1, tableName: 'students', pk: '11111111-1111-4111-8111-111111111111', op: 'U', schoolId: other.id,
        row: { id: '11111111-1111-4111-8111-111111111111', school_id: other.id, matricule: 'PIRATE', first_name: 'X', last_name: 'Y', status: 'ACTIVE', created_at: new Date().toISOString() },
        changedAt: new Date().toISOString(), origin: node.id },
      { seq: 2, tableName: 'users', pk: '22222222-2222-4222-8222-222222222222', op: 'U', schoolId: null,
        row: { id: '22222222-2222-4222-8222-222222222222', role: 'SUPER_ADMIN', first_name: 'X', last_name: 'Y', password_hash: 'x', email: 'pirate@x.ml' },
        changedAt: new Date().toISOString(), origin: node.id },
      { seq: 3, tableName: 'grades', pk: '33333333-3333-4333-8333-333333333333', op: 'U', schoolId: node.schoolId, row: { id: '33333333-3333-4333-8333-333333333333' },
        changedAt: new Date().toISOString(), origin: 'central' }, // origine usurpée
    ];
    const r = await request(app).post('/api/sync/push').set(bearer).send({ changes: forged });
    expect(r.body.refused).toBe(3);
    expect((await one(adminPool, "SELECT count(*)::int AS n FROM students WHERE matricule = 'PIRATE'")).n).toBe(0);
    expect((await one(adminPool, "SELECT count(*)::int AS n FROM users WHERE email = 'pirate@x.ml'")).n).toBe(0);
    expect((await one(adminPool, "SELECT count(*)::int AS n FROM sync_conflicts WHERE error LIKE 'Refusé%'")).n).toBe(3);
  });

  it('une instance ne peut pas écrire une autre ligne que celle annoncée, ni viser un autre établissement par clé étrangère', async () => {
    const other = await one(adminPool, 'SELECT id FROM schools WHERE id <> $1 LIMIT 1', [node.schoolId]);
    const victimSchool = await one(adminPool, 'SELECT * FROM schools WHERE id = $1', [other.id]);
    const otherStudent = await one(adminPool, 'SELECT id FROM students WHERE school_id = $1 LIMIT 1', [other.id]);
    const ownStudent = await one(adminPool, 'SELECT id FROM students WHERE school_id = $1 LIMIT 1', [node.schoolId]);
    const sa = await one(adminPool, "SELECT * FROM users WHERE role = 'SUPER_ADMIN' LIMIT 1");
    const foreignParent = await one(adminPool, `SELECT u.* FROM users u WHERE u.role = 'PARENT' AND u.school_id = $1
      AND NOT EXISTS (SELECT 1 FROM guardianships g JOIN students s ON s.id = g.student_id WHERE g.parent_id = u.id AND s.school_id = $2) LIMIT 1`, [other.id, node.schoolId]);
    const now = new Date().toISOString();
    const ch = (seq: number, tableName: string, pk: string, row: Record<string, unknown> | null, op: 'U' | 'D' = 'U', schoolId: string | null = node.schoolId): Change =>
      ({ seq, tableName, pk, op, schoolId, row, changedAt: now, origin: node.id });
    const gid = '44444444-4444-4444-8444-444444444444';
    const forged: Change[] = [
      // 1. clé annoncée = son école, ligne écrite = une autre école
      ch(1, 'schools', node.schoolId, { ...victimSchool, id: other.id, is_active: false }),
      // 2. suppression d'un élève d'une autre école en se déclarant de sa propre école
      ch(2, 'students', otherStudent.id, null, 'D'),
      // 3. rattachement de son parent à un élève d'une autre école
      ch(3, 'guardianships', gid, { id: gid, school_id: node.schoolId, parent_id: foreignParent.id, student_id: otherStudent.id, relationship: 'PERE', is_primary: false, is_active: true }),
      // 4. rattachement du super-administrateur à un élève, pour recevoir son compte
      ch(4, 'guardianships', gid, { id: gid, school_id: node.schoolId, parent_id: sa.id, student_id: ownStudent.id, relationship: 'PERE', is_primary: false, is_active: true }),
      // 5. prise de contrôle d'un parent d'une autre école en le déclarant chez soi
      ch(5, 'users', foreignParent.id, { ...foreignParent, school_id: node.schoolId, password_hash: 'pirate' }, 'U', null),
      // 6. identifiant différent de la clé, sur un compte
      ch(6, 'users', foreignParent.id, { ...foreignParent, id: sa.id, role: 'PARENT' }, 'U', null),
    ];
    const r = await request(app).post('/api/sync/push').set(bearer).send({ changes: forged });
    expect(r.body.refused).toBe(6);
    expect((await one(adminPool, 'SELECT is_active FROM schools WHERE id = $1', [other.id])).is_active).toBe(victimSchool.is_active);
    expect(await one(adminPool, 'SELECT id FROM students WHERE id = $1', [otherStudent.id])).toBeTruthy();
    expect(await one(adminPool, 'SELECT id FROM guardianships WHERE id = $1', [gid])).toBeUndefined();
    expect((await one(adminPool, 'SELECT password_hash FROM users WHERE id = $1', [foreignParent.id])).password_hash).toBe(foreignParent.password_hash);
    // Le compte super-administrateur ne descend jamais vers une instance locale
    const pulled = await request(app).get('/api/sync/pull?after=0').set(bearer);
    expect(pulled.body.changes.some((c: Change) => c.tableName === 'users' && c.pk === sa.id)).toBe(false);
  });

  it('un instance révoquée est immédiatement coupée', async () => {
    await adminPool.query('UPDATE sync_nodes SET revoked_at = now() WHERE id = $1', [node.id]);
    expect((await request(app).get('/api/sync/pull').set(bearer)).status).toBe(401);
    await adminPool.query('UPDATE sync_nodes SET revoked_at = NULL WHERE id = $1', [node.id]);
  });

  it('le journal d’audit de l’instance locale reste vérifiable sur le central', async () => {
    await edge.query("INSERT INTO audit_logs (school_id, action, entity) VALUES ($1, 'TEST_EDGE', 'test')", [node.schoolId]);
    await push();
    const v = await one(adminPool, 'SELECT * FROM audit_verify($1)', [node.id]);
    expect(Number(v.checked)).toBeGreaterThan(0);
    expect(v.broken_seq).toBeNull();
  });
});

describe('Enrôlement automatique d’une instance locale', () => {
  it('code à usage unique, échangé contre la configuration ; l’ancien jeton est invalidé', async () => {
    const dir = (await request(app).post('/api/auth/login').send({ identifier: 'direction@lycee-excellence.ml', password: 'Direction@2026' })).body.accessToken;
    const created = await request(app).post('/api/sync-admin/nodes').set({ Authorization: `Bearer ${dir}` }).send({ name: 'Mini-PC salle des professeurs' }).expect(201);
    expect(created.body.enrollmentCode).toMatch(/^KJ(-[A-Z0-9]{4}){4}$/);
    expect(created.body.installCommand).toContain(`--code ${created.body.enrollmentCode}`);
    const oldToken = created.body.token;
    expect((await request(app).get('/api/sync/pull?after=0').set({ Authorization: `Bearer ${oldToken}` })).status).toBe(200);
    expect((await request(app).post('/api/sync/enroll').send({ code: 'KJ-AAAA-BBBB-CCCC-DDDD' })).status).toBe(401);
    const e = await request(app).post('/api/sync/enroll').send({ code: created.body.enrollmentCode.toLowerCase() }).expect(200);
    expect(e.body).toMatchObject({ nodeId: created.body.id, school: { slug: 'lycee-excellence' } });
    expect(e.body.syncToken).toMatch(/^snk_/);
    expect((await request(app).get('/api/sync/pull?after=0').set({ Authorization: `Bearer ${e.body.syncToken}` })).status).toBe(200);
    expect((await request(app).get('/api/sync/pull?after=0').set({ Authorization: `Bearer ${oldToken}` })).status).toBe(401);
    // Usage unique
    expect((await request(app).post('/api/sync/enroll').send({ code: created.body.enrollmentCode })).status).toBe(401);
    // Nouveau code pour une réinstallation
    const again = await request(app).post(`/api/sync-admin/nodes/${created.body.id}/enrollment-code`).set({ Authorization: `Bearer ${dir}` }).expect(200);
    expect((await request(app).post('/api/sync/enroll').send({ code: again.body.enrollmentCode })).status).toBe(200);
  });
});
