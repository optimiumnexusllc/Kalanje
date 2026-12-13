/** Bulletins bilingues français / arabe : police arabe embarquée, langue par défaut de l'établissement, mention. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { runMigrations } from '../src/db/migrate.js';
import { seedDatabase } from '../src/db/seed.js';
import { adminPool, appPool } from '../src/db/index.js';
import { isArabic, mention, periodAr } from '../src/lib/pdf.js';

const app = createApp();
const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
let dir: string, studentId: string, periodId: string, lpeStudent: string, lpePeriod: string, dirLpe: string;
const pdf = (res: request.Response, cb: (err: Error | null, body: Buffer) => void) => {
  const chunks: Buffer[] = [];
  res.on('data', (c: Buffer) => chunks.push(c));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
};

beforeAll(async () => {
  await runMigrations();
  await seedDatabase({ quiet: true });
  dir = (await request(app).post('/api/auth/login').send({ identifier: 'direction@medersa-nour.ml', password: 'Direction@2026' })).body.accessToken;
  dirLpe = (await request(app).post('/api/auth/login').send({ identifier: 'direction@lycee-excellence.ml', password: 'Direction@2026' })).body.accessToken;
  const q = async (sql: string) => (await adminPool.query(sql)).rows[0].id as string;
  studentId = await q("SELECT s.id FROM students s JOIN schools sc ON sc.id = s.school_id WHERE sc.slug = 'medersa-nour' ORDER BY matricule LIMIT 1");
  periodId = await q("SELECT p.id FROM periods p JOIN schools sc ON sc.id = p.school_id WHERE sc.slug = 'medersa-nour' ORDER BY position LIMIT 1");
  lpeStudent = await q("SELECT s.id FROM students s JOIN schools sc ON sc.id = s.school_id JOIN grades g ON g.student_id = s.id WHERE sc.slug = 'lycee-excellence' LIMIT 1");
  lpePeriod = await q("SELECT p.id FROM periods p JOIN schools sc ON sc.id = p.school_id WHERE sc.slug = 'lycee-excellence' AND p.start_date <= now() ORDER BY p.start_date DESC LIMIT 1");
});
afterAll(async () => { await appPool.end(); await adminPool.end(); });

describe('Bulletins bilingues', () => {
  it('outils : détection de l’arabe, période et mention en arabe', () => {
    expect(isArabic('اللغة العربية')).toBe(true);
    expect(isArabic('Langue arabe')).toBe(false);
    expect(periodAr('2e trimestre')).toBe('الثلاثي الثاني');
    expect(periodAr('Semestre 1')).toBe('السداسي الأول');
    expect(mention(15, 20)).toEqual({ fr: 'Bien', ar: 'جيد جدا' });
    expect(mention(8, 10)).toEqual({ fr: 'Très bien', ar: 'ممتاز' });
  });
  it('médersa : bulletin bilingue par défaut, police arabe embarquée', async () => {
    const r = await request(app).get(`/api/students/${studentId}/report-card.pdf?periodId=${periodId}`).set(auth(dir)).buffer(true).parse(pdf).expect(200);
    expect(r.headers['content-disposition']).toContain('-bilingue.pdf');
    const body = (r.body as Buffer).toString('latin1');
    expect(body.startsWith('%PDF')).toBe(true);
    expect(body).toMatch(/NotoNaskhArabic/);
  });
  it('mise en page entièrement arabe sur demande', async () => {
    const r = await request(app).get(`/api/students/${studentId}/report-card.pdf?periodId=${periodId}&lang=ar`).set(auth(dir)).buffer(true).parse(pdf).expect(200);
    expect(r.headers['content-disposition']).toContain('-ar.pdf');
    expect((r.body as Buffer).toString('latin1')).toMatch(/NotoNaskhArabic/);
  });
  it('lycée : bulletin français sans police arabe, langue invalide refusée', async () => {
    const r = await request(app).get(`/api/students/${lpeStudent}/report-card.pdf?periodId=${lpePeriod}`).set(auth(dirLpe)).buffer(true).parse(pdf).expect(200);
    expect((r.body as Buffer).toString('latin1')).not.toMatch(/NotoNaskhArabic/);
    await request(app).get(`/api/students/${lpeStudent}/report-card.pdf?periodId=${lpePeriod}&lang=zz`).set(auth(dirLpe)).expect(400);
  });
  it('paramétrage : nom arabe et langue des bulletins', async () => {
    const sid = (await adminPool.query("SELECT id FROM schools WHERE slug = 'lycee-excellence'")).rows[0].id;
    const r = await request(app).patch(`/api/schools/${sid}`).set(auth(dirLpe)).send({ settings: { nameAr: 'ثانوية الامتياز', reportCardLanguage: 'bilingue' } }).expect(200);
    expect(r.body.settings.nameAr).toBe('ثانوية الامتياز');
    const pdfR = await request(app).get(`/api/students/${lpeStudent}/report-card.pdf?periodId=${lpePeriod}`).set(auth(dirLpe)).buffer(true).parse(pdf).expect(200);
    expect(pdfR.headers['content-disposition']).toContain('-bilingue.pdf');
    await request(app).patch(`/api/schools/${sid}`).set(auth(dirLpe)).send({ settings: { reportCardLanguage: 'klingon' } }).expect(400);
  });
});
