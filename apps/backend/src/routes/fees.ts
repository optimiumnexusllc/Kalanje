import { Router } from 'express';
import { z } from 'zod';
import { and, asc, desc, eq, isNull, or, sql } from 'drizzle-orm';
import { db, schema } from '../db/index.js';
import { parse, zDate, zId } from '../lib/validate.js';
import { badRequest, notFound } from '../lib/errors.js';
import { ADMINS, me, requireRole } from '../middleware/auth.js';
import { assertStudentAccess, guardiansOf, schoolScope } from '../lib/access.js';
import { notify } from '../lib/notify.js';
import { audit } from '../lib/audit.js';
import { money, receiptPdf, sendPdf } from '../lib/pdf.js';
import { documentBranding } from '../lib/branding.js';
import { config } from '../config.js';

const { feeItems, payments, students, classes, academicYears, schools } = schema;
export const feesRouter = Router();

/** Situation financière d'un élève pour l'année de sa classe : dû, payé, solde, détail par poste. */
export async function studentBalance(studentId: string) {
  const [st] = await db.select().from(students).where(eq(students.id, studentId));
  if (!st) throw notFound();
  const [cls] = st.classId ? await db.select().from(classes).where(eq(classes.id, st.classId)) : [];
  const yearId = cls?.yearId ?? (await db.select().from(academicYears).where(and(eq(academicYears.schoolId, st.schoolId), eq(academicYears.isCurrent, true))))[0]?.id;
  if (!yearId) return { items: [], payments: [], totalDue: 0, totalPaid: 0, balance: 0, overdue: 0, currency: 'FCFA' };
  const [school] = await db.select().from(schools).where(eq(schools.id, st.schoolId));
  const items = await db.select().from(feeItems).where(and(eq(feeItems.yearId, yearId), eq(feeItems.schoolId, st.schoolId),
    cls ? or(isNull(feeItems.classId), eq(feeItems.classId, cls.id)) : isNull(feeItems.classId))).orderBy(asc(feeItems.dueDate));
  const pays = await db.select().from(payments).where(eq(payments.studentId, st.id)).orderBy(desc(payments.paidAt));
  const yearPays = pays.filter((p) => !p.feeItemId || items.some((i) => i.id === p.feeItemId));
  const today = new Date().toISOString().slice(0, 10);
  // Paiements affectés à un poste, le reste réparti sur les postes les plus anciens
  let free = yearPays.filter((p) => !p.feeItemId).reduce((s, p) => s + p.amount, 0);
  const detail = items.map((i) => {
    let paid = yearPays.filter((p) => p.feeItemId === i.id).reduce((s, p) => s + p.amount, 0);
    const extra = Math.min(Math.max(i.amount - paid, 0), free);
    paid += extra; free -= extra;
    return { ...i, paid, remaining: Math.max(i.amount - paid, 0), status: paid >= i.amount ? 'PAYE' : i.dueDate < today ? 'EN_RETARD' : paid > 0 ? 'PARTIEL' : 'A_VENIR' };
  });
  const totalDue = items.reduce((s, i) => s + i.amount, 0);
  const totalPaid = yearPays.reduce((s, p) => s + p.amount, 0);
  return {
    items: detail, payments: yearPays, totalDue, totalPaid, balance: totalDue - totalPaid,
    overdue: detail.filter((d) => d.status === 'EN_RETARD').reduce((s, d) => s + d.remaining, 0), currency: school.settings.currency,
  };
}

/** Prochain numéro de reçu, sérialisé par établissement et préfixé par le nœud (deux instances hors connexion ne peuvent pas se chevaucher). */
export async function allocateReceiptNumber(sid: string) {
  await db.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`receipt:${sid}`}))`);
  const prefix = config.nodeId === 'central' ? 'C' : config.nodeId.replace(/-/g, '').slice(0, 4).toUpperCase();
  const [{ n }] = await db.select({ n: sql<number>`coalesce(max(nullif(split_part(${payments.receiptNumber}, '-', 3), '')::int), 0)` }).from(payments)
    .where(and(eq(payments.schoolId, sid), sql`${payments.receiptNumber} ~ ${`^R[0-9]{4}-${prefix}-[0-9]+$`}`));
  return `R${new Date().getFullYear()}-${prefix}-${String(n + 1).padStart(6, '0')}`;
}

type NewPayment = Omit<typeof payments.$inferInsert, 'receiptNumber'>;
/** Enregistre un paiement (guichet ou en ligne), émet le reçu et prévient les responsables de l'élève. */
export async function recordPayment(v: NewPayment, st: { id: string; firstName: string }) {
  const receiptNumber = await allocateReceiptNumber(v.schoolId);
  const [p] = await db.insert(payments).values({ ...v, receiptNumber }).returning();
  const bal = await studentBalance(st.id);
  const links = await guardiansOf([st.id]);
  const how = v.method === 'MOBILE_MONEY' && v.operator ? ` via ${v.operator.replace('_', ' ').toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase())}` : '';
  await notify(links.map((l) => ({ userId: l.parentId, studentId: st.id, type: 'PAYMENT' as const, sms: true,
    title: `Paiement reçu — ${st.firstName}`, body: `${money(p.amount, bal.currency)} reçus${how} (reçu ${receiptNumber}). Reste à payer : ${money(Math.max(bal.balance, 0), bal.currency)}.`,
    data: { paymentId: p.id } })));
  return { payment: p, balance: bal.balance };
}

const zFee = z.object({ yearId: zId, classId: zId.nullable().optional(), label: z.string().min(2), amount: z.number().int().positive(), dueDate: zDate });

/** L'année et la classe d'un frais doivent appartenir à l'établissement (et la classe à cette année). */
async function assertFeeTargets(sid: string, yearId: string, classId: string | null | undefined) {
  const [y] = await db.select({ id: academicYears.id }).from(academicYears).where(and(eq(academicYears.id, yearId), eq(academicYears.schoolId, sid)));
  if (!y) throw badRequest('Année scolaire étrangère à l’établissement');
  if (classId) {
    const [c] = await db.select({ id: classes.id }).from(classes).where(and(eq(classes.id, classId), eq(classes.schoolId, sid), eq(classes.yearId, yearId)));
    if (!c) throw badRequest('Classe étrangère à l’établissement ou à cette année');
  }
}

feesRouter.get('/fees/items', requireRole(...ADMINS), async (req, res) => {
  const sid = schoolScope(req);
  const rows = await db.select({ f: feeItems, c: classes.name }).from(feeItems).leftJoin(classes, eq(classes.id, feeItems.classId))
    .where(and(eq(feeItems.schoolId, sid), ...(req.query.yearId ? [eq(feeItems.yearId, String(req.query.yearId))] : []))).orderBy(asc(feeItems.dueDate));
  res.json(rows.map((r) => ({ ...r.f, className: r.c ?? 'Toutes les classes' })));
});

feesRouter.post('/fees/items', requireRole(...ADMINS), async (req, res) => {
  const body = parse(zFee, req.body);
  await assertFeeTargets(schoolScope(req), body.yearId, body.classId);
  const [f] = await db.insert(feeItems).values({ ...body, schoolId: schoolScope(req) }).returning();
  await audit(req, { action: 'CREATE', entity: 'fee_item', entityId: f.id, after: f });
  res.status(201).json(f);
});

feesRouter.patch('/fees/items/:id', requireRole(...ADMINS), async (req, res) => {
  const sid = schoolScope(req);
  const [cur] = await db.select().from(feeItems).where(and(eq(feeItems.id, parse(zId, req.params.id)), eq(feeItems.schoolId, sid)));
  if (!cur) throw notFound();
  const body = parse(zFee.partial(), req.body);
  await assertFeeTargets(sid, body.yearId ?? cur.yearId, body.classId !== undefined ? body.classId : cur.classId);
  const [f] = await db.update(feeItems).set(body).where(eq(feeItems.id, cur.id)).returning();
  await audit(req, { action: 'UPDATE', entity: 'fee_item', entityId: f.id, before: cur, after: f });
  res.json(f);
});

feesRouter.delete('/fees/items/:id', requireRole(...ADMINS), async (req, res) => {
  await db.delete(feeItems).where(and(eq(feeItems.id, parse(zId, req.params.id)), eq(feeItems.schoolId, schoolScope(req))));
  res.status(204).end();
});

feesRouter.get('/fees/students/:id', async (req, res) => {
  const st = await assertStudentAccess(me(req), parse(zId, req.params.id));
  res.json(await studentBalance(st.id));
});

/** Recouvrement par classe pour l'année en cours. */
feesRouter.get('/fees/overview', requireRole(...ADMINS), async (req, res) => {
  const sid = schoolScope(req);
  const [year] = await db.select().from(academicYears).where(and(eq(academicYears.schoolId, sid), eq(academicYears.isCurrent, true)));
  if (!year) return res.json({ classes: [], totalDue: 0, totalPaid: 0 });
  const cls = await db.select().from(classes).where(eq(classes.yearId, year.id)).orderBy(asc(classes.name));
  const out = [];
  for (const c of cls) {
    const roster = await db.select({ id: students.id }).from(students).where(and(eq(students.classId, c.id), eq(students.status, 'ACTIVE')));
    let due = 0, paid = 0, late = 0;
    for (const s of roster) { const b = await studentBalance(s.id); due += b.totalDue; paid += b.totalPaid; if (b.overdue > 0) late++; }
    out.push({ classId: c.id, className: c.name, students: roster.length, totalDue: due, totalPaid: paid, studentsLate: late });
  }
  res.json({ classes: out, totalDue: out.reduce((s, c) => s + c.totalDue, 0), totalPaid: out.reduce((s, c) => s + c.totalPaid, 0) });
});

feesRouter.get('/payments', requireRole(...ADMINS), async (req, res) => {
  const sid = schoolScope(req);
  const rows = await db.select({ p: payments, s: students, f: feeItems.label }).from(payments)
    .innerJoin(students, eq(students.id, payments.studentId)).leftJoin(feeItems, eq(feeItems.id, payments.feeItemId))
    .where(and(eq(payments.schoolId, sid), ...(req.query.studentId ? [eq(payments.studentId, String(req.query.studentId))] : [])))
    .orderBy(desc(payments.paidAt)).limit(300);
  res.json(rows.map((r) => ({ ...r.p, studentName: `${r.s.lastName} ${r.s.firstName}`, matricule: r.s.matricule, feeLabel: r.f ?? 'Acompte général' })));
});

feesRouter.post('/payments', requireRole(...ADMINS), async (req, res) => {
  const sid = schoolScope(req);
  const body = parse(z.object({
    studentId: zId, feeItemId: zId.nullable().optional(), amount: z.number().int().positive(),
    method: z.enum(['ESPECES', 'MOBILE_MONEY', 'VIREMENT', 'AUTRE']).default('ESPECES'), reference: z.string().max(100).optional().nullable(),
    operator: z.enum(['ORANGE_MONEY', 'MOOV_MONEY', 'WAVE', 'SAMA_MONEY', 'AUTRE']).optional().nullable(),
  }), req.body);
  const st = await assertStudentAccess(me(req), body.studentId);
  if (st.schoolId !== sid) throw badRequest('Élève d’un autre établissement');
  if (body.feeItemId) {
    // Le frais doit concerner cet élève : même établissement, et classe de l'élève ou toutes les classes
    const [fee] = await db.select().from(feeItems).where(and(eq(feeItems.id, body.feeItemId), eq(feeItems.schoolId, sid)));
    if (!fee || (fee.classId && fee.classId !== st.classId)) throw badRequest('Ce frais ne concerne pas cet élève');
  }
  const { payment: p, balance } = await recordPayment({ ...body, schoolId: sid, recordedBy: me(req).id }, st);
  await audit(req, { action: 'CREATE', entity: 'payment', entityId: p.id, after: p });
  res.status(201).json({ ...p, balance });
});

feesRouter.get('/payments/:id/receipt.pdf', async (req, res) => {
  const [p] = await db.select().from(payments).where(eq(payments.id, parse(zId, req.params.id)));
  if (!p) throw notFound();
  const st = await assertStudentAccess(me(req), p.studentId);
  const [school] = await db.select().from(schools).where(eq(schools.id, p.schoolId));
  const [cls] = st.classId ? await db.select().from(classes).where(eq(classes.id, st.classId)) : [];
  const [fee] = p.feeItemId ? await db.select().from(feeItems).where(eq(feeItems.id, p.feeItemId)) : [];
  const bal = await studentBalance(st.id);
  const methods = { ESPECES: 'Espèces', MOBILE_MONEY: 'Mobile money', VIREMENT: 'Virement', CARTE: 'Carte bancaire', AUTRE: 'Autre' };
  const brand = await documentBranding(p.schoolId);
  sendPdf(res, `recu-${p.receiptNumber}.pdf`, (doc) => receiptPdf(doc, {
    brand,
    school, receiptNumber: p.receiptNumber, paidAt: p.paidAt, studentName: `${st.lastName} ${st.firstName}`, matricule: st.matricule,
    className: cls?.name ?? '—', label: fee?.label ?? 'Acompte sur frais de scolarité', amount: p.amount, method: methods[p.method] + (p.operator ? ` (${p.operator.replace('_', ' ').toLowerCase()})` : ''),
    reference: p.reference, currency: school.settings.currency, balance: bal.balance,
  }));
});

