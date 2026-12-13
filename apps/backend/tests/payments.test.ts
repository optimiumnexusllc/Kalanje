/** Paiement en ligne : paramétrage des passerelles, parcours famille, webhooks signés, rapprochement idempotent. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import crypto from 'node:crypto';
import { eq } from 'drizzle-orm';
import { createApp } from '../src/app.js';
import { runMigrations } from '../src/db/migrate.js';
import { seedDatabase } from '../src/db/seed.js';
import { adminDb, adminPool, appPool, schema } from '../src/db/index.js';
import { http } from '../src/lib/payments/connectors.js';
import { reconcilePending, simulatorToken } from '../src/lib/payments/service.js';

const app = createApp();
const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
const login = async (identifier: string, password: string) => (await request(app).post('/api/auth/login').send({ identifier, password })).body.accessToken as string;
let dirA: string, dirB: string, parent: string, childA: string, childB: string;
const realFetch = http.fetch;

beforeAll(async () => {
  await runMigrations();
  await seedDatabase({ quiet: true });
  await adminPool.query('DELETE FROM online_payments; DELETE FROM payment_gateways');
  dirA = await login('direction@lycee-excellence.ml', 'Direction@2026');
  dirB = await login('direction@cs-etoiles.ml', 'Direction@2026');
  parent = await login('+22376123456', 'Parent@2026');
  const kids = (await request(app).get('/api/parent/children').set(auth(parent))).body as { id: string; school: { name: string } }[];
  childA = kids.find((k) => k.school.name.includes('Excellence'))!.id;
  childB = kids.find((k) => k.school.name.includes('Étoiles'))!.id;
});
afterAll(async () => { http.fetch = realFetch; await appPool.end(); await adminPool.end(); });

describe('Paramétrage des passerelles', () => {
  let simId: string;
  it('expose le catalogue des connecteurs du Mali', async () => {
    const r = await request(app).get('/api/payments-online/catalog').set(auth(dirA)).expect(200);
    const keys = r.body.connectors.map((c: { key: string }) => c.key);
    expect(keys).toEqual(expect.arrayContaining(['ORANGE_MONEY', 'WAVE', 'CINETPAY', 'PAYDUNYA', 'FLUTTERWAVE', 'GENERIC_HTTP', 'SIMULATOR']));
    expect(r.body.methods.MOOV_MONEY.label).toBe('Moov Money');
  });
  it('refuse le simulateur en production et les URL non HTTPS', async () => {
    await request(app).post('/api/payments-online/gateways').set(auth(dirA)).send({ connector: 'SIMULATOR', label: 'Démo', mode: 'live' }).expect(400);
    await request(app).post('/api/payments-online/gateways').set(auth(dirA))
      .send({ connector: 'GENERIC_HTTP', label: 'Moov', mode: 'live', settings: { options: { createUrl: 'http://x.ml/pay', statusUrl: 'https://x.ml/s' } } }).expect(400);
  });
  it('chiffre les identifiants et ne les renvoie que masqués', async () => {
    const r = await request(app).post('/api/payments-online/gateways').set(auth(dirA))
      .send({ connector: 'WAVE', label: 'Wave Mali', credentials: { apiKey: 'wave_ml_prod_SECRET1234', webhookSecret: 'whsec_abcdef' }, settings: { position: 2 } }).expect(201);
    expect(r.body.credentials.apiKey).toBe('••••1234');
    expect(JSON.stringify(r.body)).not.toContain('SECRET');
    const [row] = await adminDb.select().from(schema.paymentGateways).where(eq(schema.paymentGateways.id, r.body.id));
    expect(row.credentialsEnc).toMatch(/^v1\./);
    expect(row.credentialsEnc).not.toContain('SECRET');
    // Champ masqué renvoyé tel quel : la valeur enregistrée est conservée
    await request(app).patch(`/api/payments-online/gateways/${r.body.id}`).set(auth(dirA)).send({ credentials: { apiKey: '••••1234' } }).expect(200);
    const again = await request(app).get('/api/payments-online/gateways').set(auth(dirA)).expect(200);
    expect(again.body.find((g: { id: string }) => g.id === r.body.id).credentials.apiKey).toBe('••••1234');
  });
  it('cloisonne les passerelles par établissement', async () => {
    const s = await request(app).post('/api/payments-online/gateways').set(auth(dirA)).send({ connector: 'SIMULATOR', label: 'Simulateur', settings: { position: 1 } }).expect(201);
    simId = s.body.id;
    const b = await request(app).get('/api/payments-online/gateways').set(auth(dirB)).expect(200);
    expect(b.body).toHaveLength(0);
    await request(app).patch(`/api/payments-online/gateways/${simId}`).set(auth(dirB)).send({ label: 'piraté' }).expect(404);
    await request(app).get('/api/payments-online/gateways').set(auth(parent)).expect(403);
  });
  it('teste la connexion', async () => {
    const r = await request(app).post(`/api/payments-online/gateways/${simId}/test`).set(auth(dirA)).expect(200);
    expect(r.body.ok).toBe(true);
  });
});

describe('Parcours de paiement (simulateur)', () => {
  let ref: string, gw: string;
  it('propose les moyens configurés et le reste à payer', async () => {
    const r = await request(app).get(`/api/parent/children/${childA}/pay-options`).set(auth(parent)).expect(200);
    expect(r.body.balance).toBeGreaterThan(0);
    const om = r.body.methods.find((m: { method: string }) => m.method === 'ORANGE_MONEY');
    expect(om.connector).toBe('SIMULATOR');
    gw = om.gatewayId;
    // L'autre établissement n'a rien configuré
    const b = await request(app).get(`/api/parent/children/${childB}/pay-options`).set(auth(parent)).expect(200);
    expect(b.body.methods).toHaveLength(0);
  });
  it('refuse un montant supérieur au reste à payer et une passerelle d’un autre établissement', async () => {
    await request(app).post(`/api/parent/children/${childA}/pay`).set(auth(parent)).send({ gatewayId: gw, method: 'ORANGE_MONEY', amount: 999_999_999 }).expect(400);
    await request(app).post(`/api/parent/children/${childB}/pay`).set(auth(parent)).send({ gatewayId: gw, method: 'ORANGE_MONEY', amount: 1000 }).expect(400);
  });
  it('crée la demande, la page de paiement et finalise après confirmation', async () => {
    const r = await request(app).post(`/api/parent/children/${childA}/pay`).set(auth(parent))
      .send({ gatewayId: gw, method: 'ORANGE_MONEY', amount: 15000, phone: '+22376123456' }).expect(201);
    expect(r.body.status).toBe('PENDING');
    expect(r.body.checkoutUrl).toContain('/api/public/pay/simulator/');
    ref = r.body.reference;
    // Jeton de page invalide
    await request(app).get(`/api/public/pay/simulator/${ref}?t=faux`).expect(403);
    const page = await request(app).get(`/api/public/pay/simulator/${ref}?t=${simulatorToken(ref)}`).expect(200);
    expect(page.text).toContain('15 000 FCFA');
    expect(page.headers['content-security-policy']).toContain("default-src 'none'");
    const before = (await request(app).get(`/api/parent/children/${childA}/fees`).set(auth(parent))).body.totalPaid;
    await request(app).post(`/api/public/pay/simulator/${ref}`).type('form').send({ t: simulatorToken(ref), decision: 'SUCCEEDED', pin: '1234' }).expect(303);
    const st = await request(app).get(`/api/parent/online-payments/${ref}`).set(auth(parent)).expect(200);
    expect(st.body.status).toBe('SUCCEEDED');
    expect(st.body.paymentId).toBeTruthy();
    const after = (await request(app).get(`/api/parent/children/${childA}/fees`).set(auth(parent))).body;
    expect(after.totalPaid).toBe(before + 15000);
    const [p] = await adminDb.select().from(schema.payments).where(eq(schema.payments.id, st.body.paymentId));
    expect(p.method).toBe('MOBILE_MONEY');
    expect(p.operator).toBe('ORANGE_MONEY');
    expect(p.receiptNumber).toMatch(/^R\d{4}-C-\d{6}$/);
    // Reçu PDF accessible au parent
    await request(app).get(`/api/payments/${p.id}/receipt.pdf`).set(auth(parent)).expect(200);
  });
  it('n’émet jamais deux reçus (notifications répétées)', async () => {
    const [op] = await adminDb.select().from(schema.onlinePayments).where(eq(schema.onlinePayments.reference, ref));
    const [g] = await adminDb.select().from(schema.paymentGateways).where(eq(schema.paymentGateways.id, op.gatewayId!));
    await Promise.all([1, 2, 3].map(() => request(app).post(`/api/public/pay/webhook/${g.id}/${g.webhookSecret}`).send({ reference: ref })));
    const n = await adminPool.query('SELECT count(*)::int AS n FROM payments WHERE reference LIKE $1', [`${ref}%`]);
    expect(n.rows[0].n).toBe(1);
    // URL de notification avec un mauvais secret
    await request(app).post(`/api/public/pay/webhook/${g.id}/mauvais-secret`).send({ reference: ref }).expect(404);
  });
  it('trace un refus sans enregistrer de paiement', async () => {
    const r = await request(app).post(`/api/parent/children/${childA}/pay`).set(auth(parent)).send({ gatewayId: gw, method: 'WAVE', amount: 5000 }).expect(201);
    await request(app).post(`/api/public/pay/simulator/${r.body.reference}`).type('form').send({ t: simulatorToken(r.body.reference), decision: 'FAILED' }).expect(303);
    const st = await request(app).get(`/api/parent/online-payments/${r.body.reference}`).set(auth(parent)).expect(200);
    expect(st.body.status).toBe('FAILED');
    expect(st.body.paymentId).toBeNull();
    const tx = await request(app).get('/api/payments-online/transactions').set(auth(dirA)).expect(200);
    expect(tx.body.map((t: { reference: string }) => t.reference)).toEqual(expect.arrayContaining([ref, r.body.reference]));
    const stats = await request(app).get('/api/payments-online/stats').set(auth(dirA)).expect(200);
    expect(stats.body.collected).toBe(15000);
  });
  it('un autre parent ne voit pas le paiement', async () => {
    await request(app).get(`/api/parent/online-payments/${ref}`).set(auth(dirA)).expect(403);
  });
});

describe('Wave : signature des notifications et vérification serveur', () => {
  let gw: string, secret: string, ref: string;
  const sessions: Record<string, { amount: string; payment_status: string; checkout_status: string }> = {};
  beforeAll(async () => {
    http.fetch = async (url: string, init?: RequestInit) => {
      const u = new URL(url);
      if (u.pathname === '/v1/checkout/sessions' && init?.method === 'POST') {
        const b = JSON.parse(String(init.body));
        expect(new Headers(init.headers).get('Authorization')).toBe('Bearer wave_ml_prod_KEY');
        const id = `cos-${b.client_reference}`;
        sessions[id] = { amount: b.amount, payment_status: 'processing', checkout_status: 'open' };
        return new Response(JSON.stringify({ id, wave_launch_url: `https://pay.wave.com/c/${id}`, amount: b.amount }), { status: 200 });
      }
      const m = u.pathname.match(/^\/v1\/checkout\/sessions\/(.+)$/);
      if (m && sessions[m[1]]) return new Response(JSON.stringify({ id: m[1], ...sessions[m[1]], transaction_id: 'T_WAVE_1' }), { status: 200 });
      return new Response('{}', { status: 404 });
    };
    // Une seule passerelle Wave active : celle-ci
    await adminPool.query("UPDATE payment_gateways SET enabled = false WHERE connector = 'WAVE'");
    const r = await request(app).post('/api/payments-online/gateways').set(auth(dirA))
      .send({ connector: 'WAVE', label: 'Wave', credentials: { apiKey: 'wave_ml_prod_KEY', webhookSecret: 'whsec_test' }, settings: { position: 0, feePolicy: 'PASS', feePercent: 1 } }).expect(201);
    gw = r.body.id;
    secret = r.body.webhookUrl.split('/').pop();
  });
  const sign = (body: string, t = Math.floor(Date.now() / 1000)) =>
    `t=${t},v1=${crypto.createHmac('sha256', 'whsec_test').update(`${t}${body}`).digest('hex')}`;

  it('ajoute les frais à la charge de la famille et redirige vers Wave', async () => {
    const r = await request(app).post(`/api/parent/children/${childA}/pay`).set(auth(parent)).send({ gatewayId: gw, method: 'WAVE', amount: 10000 }).expect(201);
    expect(r.body.fees).toBe(100);
    expect(r.body.total).toBe(10100);
    expect(r.body.checkoutUrl).toMatch(/^https:\/\/pay\.wave\.com\//);
    ref = r.body.reference;
  });
  it('ignore une notification à la signature invalide', async () => {
    sessions[`cos-${ref}`].payment_status = 'succeeded';
    const body = JSON.stringify({ type: 'checkout.session.completed', data: { id: `cos-${ref}`, client_reference: ref } });
    await request(app).post(`/api/public/pay/webhook/${gw}/${secret}`).set('Content-Type', 'application/json').set('Wave-Signature', 't=1,v1=00').send(body).expect(200);
    const [op] = await adminDb.select().from(schema.onlinePayments).where(eq(schema.onlinePayments.reference, ref));
    expect(op.status).toBe('PENDING');
    const ev = await adminDb.select().from(schema.paymentEvents).where(eq(schema.paymentEvents.onlinePaymentId, op.id));
    expect(ev.some((e) => e.kind === 'WEBHOOK' && e.signatureOk === false)).toBe(true);
  });
  it('accepte une notification signée puis revérifie le statut chez Wave', async () => {
    const body = JSON.stringify({ type: 'checkout.session.completed', data: { id: `cos-${ref}`, client_reference: ref } });
    await request(app).post(`/api/public/pay/webhook/${gw}/${secret}`).set('Content-Type', 'application/json').set('Wave-Signature', sign(body)).send(body).expect(200);
    const [op] = await adminDb.select().from(schema.onlinePayments).where(eq(schema.onlinePayments.reference, ref));
    expect(op.status).toBe('SUCCEEDED');
    const [p] = await adminDb.select().from(schema.payments).where(eq(schema.payments.id, op.paymentId!));
    // Le montant crédité est celui des frais de scolarité, hors frais de transaction
    expect(p.amount).toBe(10000);
    expect(p.operator).toBe('WAVE');
  });
  it('rejette un paiement dont le montant encaissé est inférieur (falsification)', async () => {
    const r = await request(app).post(`/api/parent/children/${childA}/pay`).set(auth(parent)).send({ gatewayId: gw, method: 'WAVE', amount: 20000 }).expect(201);
    Object.assign(sessions[`cos-${r.body.reference}`], { amount: '100', payment_status: 'succeeded' });
    const st = await request(app).post(`/api/parent/online-payments/${r.body.reference}/check`).set(auth(parent)).expect(200);
    expect(st.body.status).toBe('FAILED');
    expect(st.body.paymentId).toBeNull();
  });
  it('rapproche les paiements en attente (notification perdue)', async () => {
    const r = await request(app).post(`/api/parent/children/${childA}/pay`).set(auth(parent)).send({ gatewayId: gw, method: 'WAVE', amount: 3000 }).expect(201);
    sessions[`cos-${r.body.reference}`].payment_status = 'succeeded';
    await adminPool.query("UPDATE online_payments SET created_at = now() - interval '5 minutes' WHERE reference = $1", [r.body.reference]);
    const res = await reconcilePending();
    expect(res.done).toBeGreaterThanOrEqual(1);
    const [op] = await adminDb.select().from(schema.onlinePayments).where(eq(schema.onlinePayments.reference, r.body.reference));
    expect(op.status).toBe('SUCCEEDED');
  });
});
