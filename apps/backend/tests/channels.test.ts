/** Canaux de communication : modem GSM (AT), Telegram, WhatsApp, acheminement en cascade, heures de silence, relais hors connexion. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createApp } from '../src/app.js';
import { runMigrations } from '../src/db/migrate.js';
import { seedDatabase } from '../src/db/seed.js';
import { adminPool, appPool } from '../src/db/index.js';
import { config } from '../src/config.js';
import { isGsm, net, splitSms } from '../src/lib/channels/adapters.js';
import { clearPolicyCache, dispatchNotifications, inQuietHours, pollTelegram, relayOffline } from '../src/lib/channels/dispatch.js';

const app = createApp();
const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
const login = async (identifier: string, password: string) => (await request(app).post('/api/auth/login').send({ identifier, password })).body.accessToken as string;
let dirA: string, dirB: string, parent: string, parentId: string, schoolA: string, modem: ChildProcess, device: string;
const smsLog = path.join(os.tmpdir(), `kalanje-modem-${process.pid}.jsonl`);
const sent = () => (fs.existsSync(smsLog) ? fs.readFileSync(smsLog, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []) as { to: string; text: string; ucs2: boolean }[];
const calls: { url: string; body: Record<string, unknown> }[] = [];
let updates: unknown[] = [];
const realFetch = net.fetch;

async function notify(type: string, title: string, sms: boolean) {
  const r = await adminPool.query(`INSERT INTO notifications (user_id, student_id, type, title, body, sms)
    SELECT $1, g.student_id, $2, $3, 'Détail de test', $4 FROM guardianships g JOIN students s ON s.id = g.student_id WHERE g.parent_id = $1 AND s.school_id = $5 LIMIT 1 RETURNING id`, [parentId, type, title, sms, schoolA]);
  return r.rows[0].id as string;
}

beforeAll(async () => {
  await runMigrations();
  const r = await seedDatabase({ quiet: true });
  schoolA = r.schoolA.id;
  await adminPool.query('UPDATE notifications SET dispatched_at = now(); DELETE FROM channel_configs; DELETE FROM user_channels; DELETE FROM message_deliveries');
  dirA = await login('direction@lycee-excellence.ml', 'Direction@2026');
  dirB = await login('direction@cs-etoiles.ml', 'Direction@2026');
  parent = await login('+22376123456', 'Parent@2026');
  parentId = (await adminPool.query("SELECT id FROM users WHERE phone = '+22376123456'")).rows[0].id;
  fs.rmSync(smsLog, { force: true });
  modem = spawn('python3', [path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures/fake-modem.py'), smsLog], { stdio: ['ignore', 'pipe', 'inherit'] });
  device = await new Promise<string>((res) => modem.stdout!.once('data', (d) => res(String(d).trim())));
  net.fetch = async (url: string, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    calls.push({ url, body });
    if (url.endsWith('/getMe')) return new Response(JSON.stringify({ ok: true, result: { username: 'KalanjeBot', first_name: 'Kalanjɛ' } }));
    if (url.endsWith('/getUpdates')) { const u = updates; updates = []; return new Response(JSON.stringify({ ok: true, result: u })); }
    if (url.endsWith('/sendMessage')) return new Response(JSON.stringify({ ok: true, result: { message_id: 7 } }));
    if (url.includes('graph.facebook.com') && url.endsWith('/messages')) return new Response(JSON.stringify({ messages: [{ id: 'wamid.1' }] }));
    return new Response('{}', { status: 404 });
  };
});
afterAll(async () => { net.fetch = realFetch; modem?.kill(); fs.rmSync(smsLog, { force: true }); await appPool.end(); await adminPool.end(); });

describe('Outils SMS', () => {
  it('choisit l’alphabet GSM ou UCS-2 et découpe les messages longs', () => {
    expect(isGsm('Absence de Moussa à 8h — é')).toBe(false); // tiret cadratin hors alphabet GSM
    expect(isGsm('Absence de Moussa a 8h, eleve note')).toBe(true);
    expect(splitSms('x'.repeat(200), false)).toHaveLength(2);
    expect(splitSms('ê'.repeat(100), true)[0]).toMatch(/^\(1\/2\) /);
  });
  it('heures de silence à cheval sur minuit (heure de Bamako)', () => {
    expect(inQuietHours({ from: '21:00', to: '06:00' }, new Date('2026-12-13T23:30:00Z'))).toBe(true);
    expect(inQuietHours({ from: '21:00', to: '06:00' }, new Date('2026-12-13T12:00:00Z'))).toBe(false);
  });
});

describe('Modem GSM local', () => {
  it('se configure, se teste et envoie un SMS (alphabet GSM puis UCS-2)', async () => {
    // Chemins hors des ports série : refusés (écriture de commandes AT dans un fichier ou un disque du serveur)
    for (const bad of ['../etc/passwd', '/dev/../etc/passwd', '/dev/../app/package.json', '/dev/sda', '/dev/mem', '/dev/shm/x'])
      await request(app).put('/api/channels/SMS_MODEM').set(auth(dirA)).send({ config: { device: bad } }).expect(400);
    const r = await request(app).put('/api/channels/SMS_MODEM').set(auth(dirA)).send({ config: { device, baud: '115200', pin: '1234' } }).expect(200);
    expect(r.body.config.pin).toBe('••••1234');
    const t = await request(app).post('/api/channels/SMS_MODEM/test').set(auth(dirA)).send({ to: '+22376000001' }).expect(200);
    expect(t.body.ok).toBe(true);
    expect(t.body.message).toContain('Orange ML');
    // « Kalanjɛ » contient un caractère hors alphabet GSM : envoi en UCS-2, restitué à l'identique
    expect(sent().at(-1)).toMatchObject({ to: '+22376000001', ucs2: true });
    // 70 caractères par SMS en UCS-2 : message découpé et numéroté
    expect(t.body.message).toContain('(2 SMS)');
    const parts = sent().slice(-2).map((x) => x.text);
    expect(parts[0]).toMatch(/^\(1\/2\) Kalanjɛ/);
    expect(parts.join('')).toContain('établissement');
  });
  it('cloisonne la configuration par établissement', async () => {
    const b = await request(app).get('/api/channels').set(auth(dirB)).expect(200);
    expect(b.body.find((c: { channel: string }) => c.channel === 'SMS_MODEM').configured).toBe(false);
    await request(app).get('/api/channels').set(auth(parent)).expect(403);
  });
});

describe('Telegram et WhatsApp', () => {
  it('le parent relie son compte Telegram par un code à usage unique', async () => {
    // Bot de la plateforme, configuré par le super-administrateur
    const sa = await login('admin@kalanje.com', 'Admin@2026');
    await request(app).put('/api/channels/TELEGRAM').set(auth(sa)).send({ config: { botToken: '123456:ABCDEF' } }).expect(200);
    const t = await request(app).post('/api/channels/TELEGRAM/test').set(auth(sa)).send({}).expect(200);
    expect(t.body.message).toContain('@KalanjeBot');
    const opts = await request(app).get('/api/me/channels').set(auth(parent)).expect(200);
    expect(opts.body.find((c: { channel: string }) => c.channel === 'TELEGRAM')).toMatchObject({ available: true, linked: false, botUsername: 'KalanjeBot' });
    const l = await request(app).post('/api/me/channels/TELEGRAM/link').set(auth(parent)).send({}).expect(200);
    expect(l.body.link).toBe(`https://t.me/KalanjeBot?start=${l.body.code}`);
    updates = [{ update_id: 10, message: { chat: { id: 555 }, text: `/start ${l.body.code}` } }];
    expect((await pollTelegram()).linked).toBe(1);
    const after = await request(app).get('/api/me/channels').set(auth(parent)).expect(200);
    expect(after.body.find((c: { channel: string }) => c.channel === 'TELEGRAM').linked).toBe(true);
    // Code déjà consommé
    updates = [{ update_id: 11, message: { chat: { id: 999 }, text: `/start ${l.body.code}` } }];
    expect((await pollTelegram()).linked).toBe(0);
  });
  it('WhatsApp : consentement explicite du parent', async () => {
    await request(app).put('/api/channels/WHATSAPP').set(auth(dirA)).send({ config: { phoneNumberId: '1098', accessToken: 'EAAG-secret', templateName: 'kalanje_notification' } }).expect(200);
    await request(app).post('/api/me/channels/WHATSAPP/link').set(auth(parent)).send({}).expect(200);
    const r = await request(app).get('/api/me/channels').set(auth(parent)).expect(200);
    expect(r.body.find((c: { channel: string }) => c.channel === 'WHATSAPP').linked).toBe(true);
  });
});

describe('Acheminement', () => {
  it('envoie sur tous les canaux reliés (Telegram, WhatsApp, SMS par le modem)', async () => {
    calls.length = 0;
    const before = sent().length;
    const id = await notify('ATTENDANCE', 'Absence — Moussa', true);
    await dispatchNotifications();
    expect(calls.some((c) => c.url.endsWith('/sendMessage') && c.body.chat_id === '555')).toBe(true);
    const wa = calls.find((c) => c.url.includes('graph.facebook.com'));
    expect(wa?.body).toMatchObject({ to: '22376123456', type: 'template' });
    expect(sent().length).toBe(before + 1);
    expect(sent().at(-1)!.text).toContain('Absence');
    const d = await adminPool.query('SELECT channel, status FROM message_deliveries WHERE notification_id = $1 ORDER BY channel', [id]);
    expect(d.rows.map((x) => `${x.channel}:${x.status}`)).toEqual(expect.arrayContaining(['TELEGRAM:SENT', 'WHATSAPP:SENT', 'SMS_MODEM:SENT']));
  });
  it('cascade : s’arrête au premier canal qui aboutit', async () => {
    await request(app).put('/api/channels/policy').set(auth(dirA)).send({ routes: { ATTENDANCE: ['TELEGRAM', 'SMS'] }, strategy: { ATTENDANCE: 'FIRST' } }).expect(200);
    clearPolicyCache();
    const before = sent().length;
    const id = await notify('ATTENDANCE', 'Retard — Moussa', true);
    await dispatchNotifications();
    expect(sent().length).toBe(before);
    const d = await adminPool.query('SELECT channel FROM message_deliveries WHERE notification_id = $1', [id]);
    expect(d.rows.map((x) => x.channel)).toEqual(['TELEGRAM']);
    await request(app).put('/api/channels/policy').set(auth(dirA)).send({ routes: { ATTENDANCE: ['BOGUS'] } }).expect(400);
  });
  it('heures de silence : les messages non urgents attendent', async () => {
    await request(app).put('/api/channels/policy').set(auth(dirA)).send({ quietHours: { from: '00:00', to: '23:59' }, urgentTypes: ['ATTENDANCE'] }).expect(200);
    clearPolicyCache();
    const grade = await notify('GRADE', 'Nouvelle note', false);
    const urgent = await notify('ATTENDANCE', 'Absence', true);
    await dispatchNotifications();
    const r = await adminPool.query('SELECT id, dispatched_at FROM notifications WHERE id = ANY($1)', [[grade, urgent]]);
    expect(r.rows.find((x) => x.id === grade).dispatched_at).toBeNull();
    expect(r.rows.find((x) => x.id === urgent).dispatched_at).not.toBeNull();
    await request(app).put('/api/channels/policy').set(auth(dirA)).send({ quietHours: null }).expect(200);
    clearPolicyCache();
  });
  it('plafond quotidien de SMS par parent', async () => {
    await request(app).put('/api/channels/policy').set(auth(dirA)).send({ routes: { ANNOUNCEMENT: ['SMS'] }, dailySmsCap: 1 }).expect(200);
    clearPolicyCache();
    const id = await notify('ANNOUNCEMENT', 'Réunion', true);
    await dispatchNotifications();
    const d = await adminPool.query('SELECT status, error FROM message_deliveries WHERE notification_id = $1', [id]);
    expect(d.rows[0]).toMatchObject({ status: 'SKIPPED' });
    await request(app).put('/api/channels/policy').set(auth(dirA)).send({ dailySmsCap: 0 }).expect(200);
    clearPolicyCache();
  });
});

describe('Coupure d’Internet : relais par l’instance locale', () => {
  it('relaie les urgences par le modem et évite le double envoi après synchronisation', async () => {
    const role = config.nodeRole;
    (config as { nodeRole: string }).nodeRole = 'edge';
    try {
      await adminPool.query("INSERT INTO sync_state (key, value) VALUES ('last_success_at', $1), ('push_cursor', '0') ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value", [new Date(Date.now() - 3600_000).toISOString()]);
      const before = sent().length;
      const id = await notify('ATTENDANCE', 'Absence urgente', true);
      const r = await relayOffline();
      expect(r.relayed).toBeGreaterThanOrEqual(1);
      expect(sent().length).toBeGreaterThan(before);
      const row = (await adminPool.query('SELECT relayed_by, dispatched_at FROM notifications WHERE id = $1', [id])).rows[0];
      expect(row.relayed_by).toBe(config.nodeId);
      // Connexion récente : pas de relais
      await adminPool.query("UPDATE sync_state SET value = $1 WHERE key = 'last_success_at'", [new Date().toISOString()]);
      const id2 = await notify('ATTENDANCE', 'Absence 2', true);
      await relayOffline();
      expect((await adminPool.query('SELECT relayed_by FROM notifications WHERE id = $1', [id2])).rows[0].relayed_by).toBeNull();
    } finally { (config as { nodeRole: string }).nodeRole = role; }
    // Le central ne renvoie pas une notification déjà relayée
    await adminPool.query("UPDATE notifications SET dispatched_at = NULL WHERE relayed_by IS NOT NULL");
    const before = sent().length;
    await adminPool.query("UPDATE notifications SET dispatched_at = now() WHERE relayed_by IS NULL");
    await dispatchNotifications();
    expect(sent().length).toBe(before);
  });
});
