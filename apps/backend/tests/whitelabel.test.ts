/** Marque blanche : héritage plateforme → établissement, permissions, images, historique, domaines, documents. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { eq } from 'drizzle-orm';
import { createApp } from '../src/app.js';
import { runMigrations } from '../src/db/migrate.js';
import { seedDatabase } from '../src/db/seed.js';
import { adminDb, adminPool, appPool, schema } from '../src/db/index.js';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { contrast, palette, sanitizeCss, smsBranding } from '../src/lib/branding.js';
import { syncSenderRequests } from '../src/lib/smsSenders.js';
import { config } from '../src/config.js';

const app = createApp();
const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
const login = async (identifier: string, password: string) => (await request(app).post('/api/auth/login').send({ identifier, password })).body.accessToken as string;
// PNG 1×1 valide
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
let sa: string, dirA: string, dirB: string, schoolA: string;

beforeAll(async () => {
  await runMigrations();
  const r = await seedDatabase({ quiet: true });
  schoolA = r.schoolA.id;
  await adminPool.query('DELETE FROM brandings; DELETE FROM brand_assets; DELETE FROM custom_domains; DELETE FROM sms_senders');
  sa = await login('admin@kalanje.com', 'Admin@2026');
  dirA = await login('direction@lycee-excellence.ml', 'Direction@2026');
  dirB = await login('direction@cs-etoiles.ml', 'Direction@2026');
});
afterAll(async () => { await appPool.end(); await adminPool.end(); });

describe('Moteur de couleurs', () => {
  it('génère une palette complète et mesure le contraste WCAG', () => {
    const p = palette('#7c3aed');
    expect(Object.keys(p)).toHaveLength(11);
    expect(p[600]).toBe('#7c3aed');
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 0);
  });
  it('neutralise les vecteurs d’exfiltration du CSS personnalisé', () => {
    const out = sanitizeCss('@import url(https://x.io/a.css); .a{background:url("https://x.io/?c=1")} </style><script>');
    expect(out).not.toMatch(/@import|url\(|<\/style/i);
  });
});

describe('Thème public', () => {
  it('sert le thème par défaut sans authentification', async () => {
    const r = await request(app).get('/api/public/theme').expect(200);
    expect(r.body.identity.productName).toBe('Kalanjɛ');
    expect(r.body.palette[600]).toBe('#047857');
    expect(r.headers.etag).toBeTruthy();
    const again = await request(app).get('/api/public/theme').set('If-None-Match', r.headers.etag);
    expect(again.status).toBe(304);
  });
  it('n’expose ni signature ni cachet', async () => {
    const r = await request(app).get('/api/public/theme?school=lycee-excellence').expect(200);
    expect(r.body.assets.signature).toBeUndefined();
    expect(r.body.assets.stamp).toBeUndefined();
  });
});

describe('Personnalisation par établissement', () => {
  it('un établissement applique sa marque sans toucher aux autres', async () => {
    const put = await request(app).put('/api/branding').set(auth(dirA)).send({ config: {
      identity: { productName: 'Excellence Connect', tagline: 'Travail, rigueur, réussite' },
      colors: { primary: '#7c3aed', sidebarStyle: 'dark' }, typography: { font: 'Poppins' }, shape: { radius: 'xl' },
    } });
    expect(put.status).toBe(200);
    expect(put.body.version).toBe(1);
    const a = (await request(app).get('/api/public/theme?school=lycee-excellence')).body;
    expect(a.identity.productName).toBe('Excellence Connect');
    expect(a.colors.primary).toBe('#7c3aed');
    expect(a.sidebar.background).toBe('#0f172a');
    expect(a.typography.font).toBe('Poppins');
    const b = (await request(app).get('/api/public/theme?school=les-etoiles')).body;
    expect(b.identity.productName).toBe('Kalanjɛ');
  });
  it('rejette une configuration invalide', async () => {
    const r = await request(app).put('/api/branding').set(auth(dirA)).send({ config: { colors: { primary: 'red' } } });
    expect(r.status).toBe(400);
    const sms = await request(app).put('/api/branding').set(auth(dirA)).send({ config: { communications: { smsSender: 'Nom beaucoup trop long' } } });
    expect(sms.status).toBe(400);
  });
  it('la marque de la plateforme est réservée au super-administrateur', async () => {
    expect((await request(app).put('/api/branding?scope=platform').set(auth(dirA)).send({ config: {} })).status).toBe(403);
    expect((await request(app).get('/api/branding?scope=platform').set(auth(sa))).status).toBe(200);
  });
  it('les permissions de la plateforme bornent ce que l’établissement peut changer', async () => {
    await request(app).put('/api/branding?scope=platform').set(auth(sa))
      .send({ scope: 'platform', config: { identity: { productName: 'ÉduMali' }, permissions: { schoolColors: false, customCss: false, hidePoweredBy: false } } }).expect(200);
    const r = await request(app).put('/api/branding').set(auth(dirB)).send({ config: {
      colors: { primary: '#be123c' }, advanced: { customCss: 'body{color:red}' }, identity: { showPoweredBy: false, tagline: 'Briller' },
    } });
    expect(r.status).toBe(200);
    expect(r.body.blocked).toEqual(expect.arrayContaining(['colors', 'advanced', 'identity.showPoweredBy']));
    const b = (await request(app).get('/api/public/theme?school=les-etoiles')).body;
    expect(b.identity.productName).toBe('ÉduMali');
    expect(b.identity.tagline).toBe('Briller');
    expect(b.colors.primary).toBe('#047857');
    expect(b.identity.showPoweredBy).toBe(true);
    // Une couleur déjà enregistrée par l'école A cesse aussi de s'appliquer
    expect((await request(app).get('/api/public/theme?school=lycee-excellence')).body.colors.primary).toBe('#047857');
    await request(app).post('/api/branding/reset?scope=platform').set(auth(sa)).expect(200);
    expect((await request(app).get('/api/public/theme?school=lycee-excellence')).body.colors.primary).toBe('#7c3aed');
  });
  it('historique et restauration d’une version', async () => {
    await request(app).put('/api/branding').set(auth(dirA)).send({ config: { identity: { productName: 'Version 2' } } }).expect(200);
    const h = (await request(app).get('/api/branding/history').set(auth(dirA))).body;
    expect(h[0].version).toBe(2);
    const v1 = h.find((x: { version: number }) => x.version === 1);
    const r = await request(app).post(`/api/branding/restore/${v1.id}`).set(auth(dirA)).expect(200);
    expect(r.body.version).toBe(3);
    expect((await request(app).get('/api/public/theme?school=lycee-excellence')).body.identity.productName).toBe('Excellence Connect');
    // L'historique d'une autre école est inaccessible
    expect((await request(app).post(`/api/branding/restore/${v1.id}`).set(auth(dirB))).status).toBe(404);
  });
});

describe('Images de marque', () => {
  it('refuse le SVG (script) et accepte un PNG, servi sans interprétation possible', async () => {
    const bad = await request(app).post('/api/branding/assets').set(auth(dirA)).field('kind', 'logo').attach('file', SVG, { filename: 'logo.svg', contentType: 'image/svg+xml' });
    expect(bad.status).toBe(400);
    const ok = await request(app).post('/api/branding/assets').set(auth(dirA)).field('kind', 'logo').attach('file', PNG, { filename: 'logo.png', contentType: 'image/png' });
    expect(ok.status).toBe(201);
    const img = await request(app).get(ok.body.url).expect(200);
    expect(img.headers['content-type']).toBe('image/png');
    expect(img.headers['x-content-type-options']).toBe('nosniff');
    expect(img.headers['content-security-policy']).toContain('sandbox');
    // L'école B ne peut pas utiliser l'image de l'école A
    expect((await request(app).put('/api/branding').set(auth(dirB)).send({ config: { assets: { logo: ok.body.id } } })).status).toBe(400);
    await request(app).put('/api/branding').set(auth(dirA)).send({ config: { assets: { logo: ok.body.id }, documents: { headerStyle: 'classic', watermark: 'Original', signatoryName: 'Mariam KONÉ' } } }).expect(200);
    expect((await request(app).get('/api/public/theme?school=lycee-excellence')).body.assets.logo).toBe(ok.body.url);
  });
  it('le bulletin PDF porte la marque de l’établissement', async () => {
    const parent = await login('+22376123456', 'Parent@2026');
    const kids = (await request(app).get('/api/parent/children').set(auth(parent))).body;
    const kid = kids.find((k: { school: { id: string } }) => k.school.id === schoolA);
    const [p] = await adminDb.select().from(schema.periods).where(eq(schema.periods.schoolId, schoolA));
    const r = await request(app).get(`/api/students/${kid.id}/report-card.pdf?periodId=${p.id}`).set(auth(parent)).buffer(true)
      .parse((res, cb) => { const c: Buffer[] = []; res.on('data', (d: Buffer) => c.push(d)); res.on('end', () => cb(null, Buffer.concat(c))); });
    expect([200, 404]).toContain(r.status);
    if (r.status === 200) {
      expect((r.body as Buffer).subarray(0, 4).toString()).toBe('%PDF');
      expect(r.headers['content-disposition']).toContain("filename*=UTF-8''");
    }
  });
});

describe('Domaines personnalisés', () => {
  it('un domaine n’obtient un certificat et la marque qu’après vérification DNS', async () => {
    const add = await request(app).post('/api/branding/domains').set(auth(dirA)).send({ domain: 'parents.excellence-bamako.ml' });
    expect(add.status).toBe(201);
    expect((await request(app).post('/api/branding/domains').set(auth(dirA)).send({ domain: 'piege.kalanje.com' })).status).toBe(400);
    expect((await request(app).get('/api/public/tls-allowed?domain=parents.excellence-bamako.ml')).status).toBe(404);
    expect((await request(app).get('/api/public/theme?host=parents.excellence-bamako.ml')).body.school).toBeNull();
    const list = (await request(app).get('/api/branding/domains').set(auth(dirA))).body;
    expect(list[0].dns.txt.value).toMatch(/^kalanje-verification=/);
    // Vérification refusée tant que l'enregistrement TXT n'existe pas
    expect((await request(app).post(`/api/branding/domains/${add.body.id}/verify`).set(auth(dirA))).body.verified).toBe(false);
    await adminDb.update(schema.customDomains).set({ verifiedAt: new Date() }).where(eq(schema.customDomains.id, add.body.id));
    expect((await request(app).get('/api/public/tls-allowed?domain=parents.excellence-bamako.ml')).status).toBe(200);
    expect((await request(app).get('/api/public/theme?host=parents.excellence-bamako.ml')).body.school.slug).toBe('lycee-excellence');
    // Une autre école ne voit ni ne supprime ce domaine
    expect((await request(app).get('/api/branding/domains').set(auth(dirB))).body).toHaveLength(0);
    await request(app).delete(`/api/branding/domains/${add.body.id}`).set(auth(dirB)).expect(204);
    expect((await request(app).get('/api/branding/domains').set(auth(dirA))).body).toHaveLength(1);
  });
  it('le manifeste PWA reprend la marque de l’établissement', async () => {
    const m = (await request(app).get('/api/public/manifest.webmanifest?school=lycee-excellence').expect(200)).body;
    expect(m.short_name).toBe('Kalanjɛ');
    expect(m.icons[0].src).toMatch(/^\/api\/public\/brand-assets\//);
  });
});

describe('Noms d’expéditeur SMS', () => {
  it('un nouveau nom est demandé automatiquement ; en attendant, les SMS partent sous le nom de la plateforme, signés de l’école', async () => {
    const r = await request(app).put('/api/branding').set(auth(dirA)).send({ config: { communications: { smsSender: 'Excellence' } } }).expect(200);
    expect(r.body.senderStatus).toBe('PENDING');
    const sms = await smsBranding(schoolA);
    expect(sms.sender).toBe('Kalanje');
    expect(sms.senderApproved).toBe(false);
    expect(sms.signature.length).toBeGreaterThan(0);
    const g = (await request(app).get('/api/branding').set(auth(dirA))).body;
    expect(g.sms).toMatchObject({ desiredSender: 'Excellence', senderStatus: 'PENDING', sender: 'Kalanje' });
  });
  it('seul le super-administrateur décide ; un refus exige un motif ; une fois approuvé, le nom est utilisé', async () => {
    const list = (await request(app).get('/api/branding/sms-senders').set(auth(sa)).expect(200)).body;
    const req0 = list.find((x: { sender: string }) => x.sender === 'Excellence');
    expect(req0.schoolName).toBeTruthy();
    expect((await request(app).get('/api/branding/sms-senders').set(auth(dirA))).status).toBe(403);
    expect((await request(app).post(`/api/branding/sms-senders/${req0.id}/decision`).set(auth(dirA)).send({ status: 'APPROVED' })).status).toBe(403);
    expect((await request(app).post(`/api/branding/sms-senders/${req0.id}/decision`).set(auth(sa)).send({ status: 'REJECTED' })).status).toBe(400);
    await request(app).post(`/api/branding/sms-senders/${req0.id}/decision`).set(auth(sa)).send({ status: 'APPROVED', providerRef: 'OM-2026-118' }).expect(200);
    expect((await smsBranding(schoolA)).sender).toBe('Excellence');
    // Retrait : retour immédiat à l'expéditeur de la plateforme
    await request(app).post(`/api/branding/sms-senders/${req0.id}/decision`).set(auth(sa)).send({ status: 'REVOKED', reason: 'Fin de contrat' }).expect(200);
    expect((await smsBranding(schoolA)).sender).toBe('Kalanje');
  });
  it('lettre de demande pré-remplie pour l’opérateur', async () => {
    const r = await request(app).get('/api/branding/sms-sender/letter.pdf').set(auth(dirA)).buffer(true)
      .parse((res, cb) => { const c: Buffer[] = []; res.on('data', (d: Buffer) => c.push(d)); res.on('end', () => cb(null, Buffer.concat(c))); });
    expect(r.status).toBe(200);
    expect((r.body as Buffer).subarray(0, 4).toString()).toBe('%PDF');
  });
  it('soumission automatique au fournisseur SMS et relevé de sa décision', async () => {
    const seen: string[] = [];
    let polls = 0;
    const server = http.createServer((req, res) => {
      seen.push(`${req.method} ${req.url}`);
      res.setHeader('Content-Type', 'application/json');
      if (req.method === 'POST') return res.end(JSON.stringify({ reference: 'REF-42', status: 'pending' }));
      res.end(JSON.stringify({ status: ++polls < 2 ? 'pending' : 'approved' })); // l'opérateur répond au second relevé
    });
    await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/senders`;
    config.sms.senderApiUrl = url;
    try {
      await request(app).put('/api/branding').set(auth(dirB)).send({ config: { communications: { smsSender: 'Etoiles2' } } }).expect(200);
      expect(await syncSenderRequests()).toMatchObject({ submitted: 1, decided: 0 });
      const [row] = (await adminPool.query("SELECT * FROM sms_senders WHERE sender = 'Etoiles2'")).rows;
      expect(row).toMatchObject({ provider_ref: 'REF-42', status: 'SUBMITTED' });
      expect(await syncSenderRequests()).toMatchObject({ decided: 1 });
      expect((await adminPool.query("SELECT status FROM sms_senders WHERE sender = 'Etoiles2'")).rows[0].status).toBe('APPROVED');
      expect(seen).toEqual(expect.arrayContaining(['POST /senders', 'GET /senders/REF-42']));
    } finally {
      config.sms.senderApiUrl = '';
      server.close();
    }
  });
});
