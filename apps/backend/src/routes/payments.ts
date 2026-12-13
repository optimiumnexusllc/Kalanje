import express, { Router } from 'express';
import { z } from 'zod';
import { and, desc, eq, gte, sql } from 'drizzle-orm';
import { adminDb, db, schema } from '../db/index.js';
import { parse, zId, zPhone } from '../lib/validate.js';
import { badRequest, forbidden, notFound } from '../lib/errors.js';
import { ADMINS, me, requireRole } from '../middleware/auth.js';
import { assertStudentAccess, schoolScope } from '../lib/access.js';
import { audit } from '../lib/audit.js';
import { config } from '../config.js';
import { CONNECTORS, PAY_METHODS, ProviderError, catalog, computeFees, type PayMethod } from '../lib/payments/connectors.js';
import {
  gatewayCtx, handleWebhook, mergeCredentials, newWebhookSecret, offerFor, publicGateway, reconcile, schoolCurrency, simulatorToken, startPayment,
} from '../lib/payments/service.js';
import { safeEqual } from '../lib/crypto.js';
import { assertModule } from './parent.js';
import { studentBalance } from './fees.js';

const { paymentGateways, onlinePayments, paymentEvents, students, feeItems, users, schools } = schema;

// ═══ Paramétrage des passerelles (direction / super-administrateur) ═══
export const paymentsAdminRouter = Router();
paymentsAdminRouter.use(requireRole(...ADMINS));

paymentsAdminRouter.get('/catalog', (_req, res) => {
  res.json({ connectors: catalog(), methods: PAY_METHODS, webhookBase: `${config.publicUrl}/api/public/pay/webhook` });
});

paymentsAdminRouter.get('/gateways', async (req, res) => {
  const rows = await db.select().from(paymentGateways).where(eq(paymentGateways.schoolId, schoolScope(req))).orderBy(paymentGateways.createdAt);
  res.json(rows.map(publicGateway).sort((a, b) => (a.settings.position ?? 50) - (b.settings.position ?? 50)));
});

const METHODS = Object.keys(PAY_METHODS) as [PayMethod, ...PayMethod[]];
const zGatewaySettings = z.object({
  methods: z.array(z.enum(METHODS)).max(6), feePolicy: z.enum(['ABSORB', 'PASS']),
  feePercent: z.number().min(0).max(10), feeFixed: z.number().int().min(0).max(5000),
  minAmount: z.number().int().min(0).max(10_000_000), maxAmount: z.number().int().min(0).max(100_000_000).optional(),
  position: z.number().int().min(0).max(999), allowPartial: z.boolean(), expiryMinutes: z.number().int().min(5).max(1440),
  options: z.record(z.string().max(40), z.string().max(4000)),
}).partial();
const zGateway = z.object({
  connector: z.string().refine((k) => k in CONNECTORS, 'Connecteur inconnu'),
  label: z.string().min(2).max(80), enabled: z.boolean().default(true), mode: z.enum(['sandbox', 'live']).default('sandbox'),
  credentials: z.record(z.string().max(60), z.string().max(4000).nullable()).optional(),
  settings: zGatewaySettings.default({}),
});

/** Validation des options propres au connecteur (URL https obligatoires en production). */
function checkOptions(connector: string, mode: string, options: Record<string, string> | undefined) {
  const c = CONNECTORS[connector];
  for (const f of c.options) {
    const v = options?.[f.key];
    if (f.type === 'url' && v) {
      let u: URL;
      try { u = new URL(v.replace(/\{\{\w+\}\}/g, 'x')); } catch { throw badRequest(`${f.label} : URL invalide`); }
      if (mode === 'live' && u.protocol !== 'https:') throw badRequest(`${f.label} : HTTPS obligatoire en production`);
    }
  }
  if (connector === 'GENERIC_HTTP' && options?.bodyTemplate) {
    try { JSON.parse(options.bodyTemplate.replace(/\{\{\w+\}\}/g, '0')); } catch { throw badRequest('Modèle du corps JSON invalide'); }
  }
}

paymentsAdminRouter.post('/gateways', async (req, res) => {
  const sid = schoolScope(req);
  const b = parse(zGateway, req.body);
  if (b.connector === 'SIMULATOR' && b.mode === 'live') throw badRequest('Le simulateur ne peut pas être utilisé en production');
  checkOptions(b.connector, b.mode, b.settings.options);
  const [g] = await db.insert(paymentGateways).values({
    schoolId: sid, connector: b.connector, label: b.label, enabled: b.enabled, mode: b.mode, settings: b.settings,
    credentialsEnc: mergeCredentials(null, b.credentials as Record<string, string>, b.connector), webhookSecret: newWebhookSecret(), createdBy: me(req).id,
  }).returning();
  await audit(req, { action: 'CREATE', entity: 'payment_gateway', entityId: g.id, after: { connector: g.connector, label: g.label, mode: g.mode } });
  res.status(201).json(publicGateway(g));
});

async function ownGateway(req: express.Request) {
  const [g] = await db.select().from(paymentGateways).where(and(eq(paymentGateways.id, parse(zId, req.params.id)), eq(paymentGateways.schoolId, schoolScope(req))));
  if (!g) throw notFound('Passerelle introuvable');
  return g;
}

paymentsAdminRouter.patch('/gateways/:id', async (req, res) => {
  const g = await ownGateway(req);
  const b = parse(zGateway.omit({ connector: true }).partial().extend({ settings: zGatewaySettings.optional() }), req.body);
  const mode = b.mode ?? g.mode;
  if (g.connector === 'SIMULATOR' && mode === 'live') throw badRequest('Le simulateur ne peut pas être utilisé en production');
  const settings = b.settings ? { ...g.settings, ...b.settings, options: { ...(g.settings.options ?? {}), ...(b.settings.options ?? {}) } } : g.settings;
  checkOptions(g.connector, mode, settings.options);
  const [u] = await db.update(paymentGateways).set({
    label: b.label ?? g.label, enabled: b.enabled ?? g.enabled, mode, settings,
    credentialsEnc: b.credentials ? mergeCredentials(g, b.credentials as Record<string, string>) : g.credentialsEnc,
    // Changer d'identifiants ou de mode invalide le dernier test de connexion
    ...(b.credentials || b.mode ? { lastTestOk: null, lastTestMessage: null, lastTestAt: null } : {}),
    updatedAt: new Date(),
  }).where(eq(paymentGateways.id, g.id)).returning();
  await audit(req, { action: 'UPDATE', entity: 'payment_gateway', entityId: g.id,
    after: { label: u.label, enabled: u.enabled, mode: u.mode, settings: u.settings, credentialsChanged: !!b.credentials } });
  res.json(publicGateway(u));
});

/** Nouveau secret d'URL de notification (en cas de fuite). */
paymentsAdminRouter.post('/gateways/:id/rotate-webhook', async (req, res) => {
  const g = await ownGateway(req);
  const [u] = await db.update(paymentGateways).set({ webhookSecret: newWebhookSecret(), updatedAt: new Date() }).where(eq(paymentGateways.id, g.id)).returning();
  await audit(req, { action: 'ROTATE_WEBHOOK', entity: 'payment_gateway', entityId: g.id });
  res.json(publicGateway(u));
});

paymentsAdminRouter.delete('/gateways/:id', async (req, res) => {
  const g = await ownGateway(req);
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(onlinePayments).where(eq(onlinePayments.gatewayId, g.id));
  // Une passerelle déjà utilisée est désactivée plutôt que supprimée (traçabilité des transactions)
  if (n > 0) await db.update(paymentGateways).set({ enabled: false, updatedAt: new Date() }).where(eq(paymentGateways.id, g.id));
  else await db.delete(paymentGateways).where(eq(paymentGateways.id, g.id));
  await audit(req, { action: n > 0 ? 'DISABLE' : 'DELETE', entity: 'payment_gateway', entityId: g.id });
  res.json({ ok: true, disabled: n > 0 });
});

paymentsAdminRouter.post('/gateways/:id/test', async (req, res) => {
  const g = await ownGateway(req);
  const c = CONNECTORS[g.connector];
  let r: { ok: boolean; message: string };
  try { r = await c.test(gatewayCtx(g)); } catch (e) { r = { ok: false, message: e instanceof ProviderError ? e.message : `Échec : ${(e as Error).message}` }; }
  await db.update(paymentGateways).set({ lastTestAt: new Date(), lastTestOk: r.ok, lastTestMessage: r.message.slice(0, 300) }).where(eq(paymentGateways.id, g.id));
  await audit(req, { action: 'TEST', entity: 'payment_gateway', entityId: g.id, after: r });
  res.json(r);
});

/** Aperçu de ce que voient les familles : moyens proposés et frais appliqués. */
paymentsAdminRouter.get('/preview', async (req, res) => {
  const amount = Number(req.query.amount ?? 50_000) || 50_000;
  const offer = await offerFor(schoolScope(req), { includeSandbox: true });
  res.json(offer.map((o) => ({ ...o, fees: computeFees(amount, { feePolicy: o.feePolicy as 'ABSORB' | 'PASS', feePercent: o.feePercent, feeFixed: o.feeFixed }) })));
});

paymentsAdminRouter.get('/transactions', async (req, res) => {
  const sid = schoolScope(req);
  const q = parse(z.object({ status: z.enum(['PENDING', 'SUCCEEDED', 'FAILED', 'EXPIRED', 'CANCELLED']).optional(), days: z.coerce.number().int().min(1).max(366).default(90) }), req.query);
  const since = new Date(Date.now() - q.days * 86400_000);
  const rows = await db.select({ o: onlinePayments, s: students, f: feeItems.label, gw: paymentGateways.label, payer: sql<string>`${users.firstName} || ' ' || ${users.lastName}` })
    .from(onlinePayments).innerJoin(students, eq(students.id, onlinePayments.studentId))
    .leftJoin(feeItems, eq(feeItems.id, onlinePayments.feeItemId)).leftJoin(paymentGateways, eq(paymentGateways.id, onlinePayments.gatewayId))
    .leftJoin(users, eq(users.id, onlinePayments.payerId))
    .where(and(eq(onlinePayments.schoolId, sid), gte(onlinePayments.createdAt, since), q.status ? eq(onlinePayments.status, q.status) : undefined))
    .orderBy(desc(onlinePayments.createdAt)).limit(500);
  res.json(rows.map((r) => ({ ...r.o, providerData: undefined, studentName: `${r.s.lastName} ${r.s.firstName}`, matricule: r.s.matricule,
    feeLabel: r.f ?? 'Acompte général', gateway: r.gw, payer: r.payer })));
});

paymentsAdminRouter.get('/stats', async (req, res) => {
  const sid = schoolScope(req);
  const r = await db.execute(sql`
    SELECT method, status, count(*)::int AS n, coalesce(sum(amount), 0)::bigint AS amount
    FROM online_payments WHERE school_id = ${sid} AND created_at > now() - interval '30 days' GROUP BY method, status`);
  const rows = r.rows as { method: string; status: string; n: number; amount: string }[];
  const ok = rows.filter((x) => x.status === 'SUCCEEDED');
  const total = rows.reduce((s, x) => s + x.n, 0);
  res.json({
    collected: ok.reduce((s, x) => s + Number(x.amount), 0), succeeded: ok.reduce((s, x) => s + x.n, 0), total,
    pending: rows.filter((x) => x.status === 'PENDING').reduce((s, x) => s + x.n, 0),
    successRate: total ? Math.round((ok.reduce((s, x) => s + x.n, 0) / total) * 100) : null,
    byMethod: Object.keys(PAY_METHODS).map((m) => ({ method: m, label: PAY_METHODS[m as PayMethod].label, color: PAY_METHODS[m as PayMethod].color,
      amount: ok.filter((x) => x.method === m).reduce((s, x) => s + Number(x.amount), 0), count: ok.filter((x) => x.method === m).reduce((s, x) => s + x.n, 0) }))
      .filter((x) => x.count > 0),
  });
});

paymentsAdminRouter.get('/transactions/:id/events', async (req, res) => {
  const id = parse(zId, req.params.id);
  const [o] = await db.select().from(onlinePayments).where(and(eq(onlinePayments.id, id), eq(onlinePayments.schoolId, schoolScope(req))));
  if (!o) throw notFound();
  res.json(await db.select().from(paymentEvents).where(eq(paymentEvents.onlinePaymentId, id)).orderBy(paymentEvents.createdAt));
});

/** Vérification manuelle auprès de l'opérateur (paiement resté « en attente »). */
paymentsAdminRouter.post('/transactions/:id/verify', async (req, res) => {
  const id = parse(zId, req.params.id);
  const [o] = await db.select().from(onlinePayments).where(and(eq(onlinePayments.id, id), eq(onlinePayments.schoolId, schoolScope(req))));
  if (!o) throw notFound();
  // Vérification serveur à serveur ; la finalisation s'écrit dans sa propre transaction (contexte système)
  const r = await reconcile(id, 'manual');
  await audit(req, { action: 'ONLINE_PAYMENT_VERIFY', entity: 'online_payment', entityId: id, after: { status: r.status } });
  res.json({ status: r.status, failureReason: r.failureReason });
});

// ═══ Côté familles ═══
export const paymentsParentRouter = Router();
paymentsParentRouter.use(requireRole('PARENT'));

paymentsParentRouter.get('/children/:id/pay-options', async (req, res) => {
  const st = await assertStudentAccess(me(req), parse(zId, req.params.id));
  await assertModule(st.schoolId, 'fees');
  await assertModule(st.schoolId, 'onlinePayments');
  const [offer, bal] = await Promise.all([offerFor(st.schoolId), studentBalance(st.id)]);
  res.json({ methods: offer, balance: bal.balance, currency: bal.currency,
    items: bal.items.filter((i) => i.remaining > 0).map((i) => ({ id: i.id, label: i.label, remaining: i.remaining, dueDate: i.dueDate, status: i.status })) });
});

paymentsParentRouter.post('/children/:id/pay', async (req, res) => {
  const st = await assertStudentAccess(me(req), parse(zId, req.params.id));
  await assertModule(st.schoolId, 'fees');
  await assertModule(st.schoolId, 'onlinePayments');
  const b = parse(z.object({
    gatewayId: zId, method: z.enum(METHODS), amount: z.number().int().positive().max(100_000_000),
    feeItemId: zId.nullable().optional(), phone: zPhone.optional().nullable(),
  }), req.body);
  const bal = await studentBalance(st.id);
  if (bal.balance <= 0) throw badRequest('Aucun montant restant à payer');
  let feeLabel = 'Frais de scolarité';
  if (b.feeItemId) {
    const item = bal.items.find((i) => i.id === b.feeItemId);
    if (!item) throw badRequest('Ce frais ne concerne pas cet élève');
    if (b.amount > item.remaining) throw badRequest('Montant supérieur au reste à payer pour ce frais');
    feeLabel = item.label;
  } else if (b.amount > bal.balance) throw badRequest('Montant supérieur au reste à payer');
  const offer = (await offerFor(st.schoolId)).find((o) => o.gatewayId === b.gatewayId && o.method === b.method);
  if (offer && !offer.allowPartial && b.feeItemId && b.amount !== bal.items.find((i) => i.id === b.feeItemId)!.remaining) throw badRequest('Le paiement partiel n’est pas autorisé : réglez le solde du frais');
  // Anti-doublon : une demande en cours pour ce frais est réutilisée tant qu'elle n'a pas expiré
  const [dup] = await db.select().from(onlinePayments).where(and(eq(onlinePayments.studentId, st.id), eq(onlinePayments.payerId, me(req).id),
    eq(onlinePayments.status, 'PENDING'), eq(onlinePayments.method, b.method), eq(onlinePayments.amount, b.amount),
    b.feeItemId ? eq(onlinePayments.feeItemId, b.feeItemId) : sql`${onlinePayments.feeItemId} IS NULL`, gte(onlinePayments.expiresAt, new Date())));
  if (dup?.checkoutUrl) return res.json({ ...pub(dup), reused: true });
  const [payer] = await db.select().from(users).where(eq(users.id, me(req).id));
  const r = await startPayment({
    schoolId: st.schoolId, studentId: st.id, studentName: `${st.firstName} ${st.lastName}`, feeItemId: b.feeItemId ?? null, feeLabel,
    payerId: payer.id, payerName: `${payer.firstName} ${payer.lastName}`, payerEmail: payer.email, payerPhone: b.phone ?? payer.phone,
    amount: b.amount, method: b.method, gatewayId: b.gatewayId, currency: await schoolCurrency(st.schoolId),
  });
  await audit(req, { action: 'ONLINE_PAYMENT_START', entity: 'online_payment', entityId: r.id, schoolId: st.schoolId, after: { amount: r.amount, method: r.method, status: r.status } });
  res.status(r.status === 'FAILED' ? 200 : 201).json({ ...pub(r), instructions: r.instructions });
});

const pub = (o: typeof onlinePayments.$inferSelect) => ({
  id: o.id, reference: o.reference, status: o.status, method: o.method, amount: o.amount, fees: o.fees, total: o.total, currency: o.currency,
  checkoutUrl: o.status === 'PENDING' ? o.checkoutUrl : null, instructions: (o.providerData?.instructions as string | null) ?? null,
  failureReason: o.failureReason, paymentId: o.paymentId, createdAt: o.createdAt, completedAt: o.completedAt, expiresAt: o.expiresAt,
});

paymentsParentRouter.get('/children/:id/online-payments', async (req, res) => {
  const st = await assertStudentAccess(me(req), parse(zId, req.params.id));
  const rows = await db.select().from(onlinePayments).where(and(eq(onlinePayments.studentId, st.id), eq(onlinePayments.payerId, me(req).id)))
    .orderBy(desc(onlinePayments.createdAt)).limit(30);
  res.json(rows.map(pub));
});

/** Statut d'un paiement (par référence, au retour de la page de l'opérateur). */
paymentsParentRouter.get('/online-payments/:ref', async (req, res) => {
  const ref = parse(z.string().regex(/^KJ[0-9A-Z]{6,30}$/), req.params.ref);
  const [o] = await db.select().from(onlinePayments).where(eq(onlinePayments.reference, ref));
  if (!o || o.payerId !== me(req).id) throw notFound('Paiement introuvable');
  res.json(pub(o));
});

/** Demande de vérification immédiate (bouton « J'ai payé »). Le résultat est relu ensuite. */
paymentsParentRouter.post('/online-payments/:ref/check', async (req, res) => {
  const ref = parse(z.string().regex(/^KJ[0-9A-Z]{6,30}$/), req.params.ref);
  const [o] = await db.select().from(onlinePayments).where(eq(onlinePayments.reference, ref));
  if (!o || o.payerId !== me(req).id) throw notFound('Paiement introuvable');
  res.json(pub(o.status === 'PENDING' ? await reconcile(o.id, 'payer') : o));
});

// ═══ Points d'entrée publics : notifications des opérateurs, simulateur ═══
export const paymentsPublicRouter = Router();

/** Notification d'un opérateur. Corps brut conservé pour la vérification de signature HMAC. */
paymentsPublicRouter.post('/webhook/:gid/:secret', express.raw({ type: () => true, limit: '256kb' }), async (req, res) => {
  const gid = parse(zId, req.params.gid);
  const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.from('');
  const r = await handleWebhook(gid, String(req.params.secret).slice(0, 100), raw, req.headers);
  res.json(r);
});

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

/** Page de paiement simulée (passerelle « Simulateur ») : démonstration sans argent réel. */
paymentsPublicRouter.get('/simulator/:ref', async (req, res) => {
  const ref = String(req.params.ref);
  const t = String(req.query.t ?? '');
  if (!/^KJ[0-9A-Z]{6,30}$/.test(ref) || !safeEqual(t, simulatorToken(ref))) throw forbidden();
  const [o] = await adminDb.select().from(onlinePayments).where(and(eq(onlinePayments.reference, ref), eq(onlinePayments.connector, 'SIMULATOR')));
  if (!o) throw notFound();
  const [s] = await adminDb.select({ name: schools.name }).from(schools).where(eq(schools.id, o.schoolId));
  const m = PAY_METHODS[o.method as PayMethod] ?? { label: o.method, color: '#0f5132' };
  const amount = o.total.toLocaleString('fr-FR').replace(/ | /g, ' ');
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  // Page autonome : styles en ligne, aucun script ; le formulaire peut rediriger vers le portail des familles
  const back = (() => { try { return new URL(config.parentsUrl).origin; } catch { return ''; } })();
  res.setHeader('Content-Security-Policy', `default-src 'none'; style-src 'unsafe-inline'; form-action 'self' ${back}; frame-ancestors 'none'; base-uri 'none'`);
  res.send(`<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(m.label)} — paiement simulé</title><style>
body{margin:0;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#f1f5f9;display:grid;place-items:center;min-height:100vh;color:#0f172a}
.card{background:#fff;border-radius:20px;box-shadow:0 20px 50px -20px rgba(15,23,42,.35);width:min(400px,92vw);overflow:hidden}
.top{background:${m.color};color:#fff;padding:22px 24px}.top b{font-size:20px}.top small{display:block;opacity:.85;margin-top:4px}
.body{padding:22px 24px}.amt{font-size:32px;font-weight:800;margin:6px 0 2px}.muted{color:#64748b;font-size:13px}
.row{display:flex;justify-content:space-between;font-size:14px;padding:8px 0;border-bottom:1px dashed #e2e8f0}
.pin{letter-spacing:.5em;font-size:22px;text-align:center;border:1px solid #cbd5e1;border-radius:12px;padding:12px;width:100%;box-sizing:border-box;margin:14px 0}
button{width:100%;border:0;border-radius:12px;padding:14px;font-weight:700;font-size:15px;cursor:pointer;margin-top:8px}
.ok{background:${m.color};color:#fff}.ko{background:#f1f5f9;color:#334155}.sim{background:#fef3c7;color:#92400e;font-size:12px;padding:8px 12px;border-radius:10px;margin-top:14px}
</style></head><body><form class="card" method="post">
<div class="top"><b>${esc(m.label)}</b><small>Paiement marchand · ${esc(s?.name ?? '')}</small></div>
<div class="body"><div class="muted">Montant à payer</div><div class="amt">${amount} FCFA</div>
<div class="row"><span>Référence</span><b>${esc(o.reference)}</b></div>
${o.payerPhone ? `<div class="row"><span>Numéro</span><b>${esc(o.payerPhone)}</b></div>` : ''}
<input class="pin" name="pin" inputmode="numeric" maxlength="4" placeholder="••••" aria-label="Code secret">
<input type="hidden" name="t" value="${esc(t)}">
<button class="ok" name="decision" value="SUCCEEDED">Confirmer le paiement</button>
<button class="ko" name="decision" value="FAILED">Refuser</button>
<button class="ko" name="decision" value="CANCELLED">Annuler</button>
<div class="sim">Mode simulation : aucun argent réel n’est débité. Saisissez n’importe quel code.</div></div></form></body></html>`);
});

paymentsPublicRouter.post('/simulator/:ref', express.urlencoded({ extended: false, limit: '4kb' }), async (req, res) => {
  const ref = String(req.params.ref);
  const b = req.body as { t?: string; decision?: string };
  if (!/^KJ[0-9A-Z]{6,30}$/.test(ref) || !safeEqual(String(b.t ?? ''), simulatorToken(ref))) throw forbidden();
  const decision = ['SUCCEEDED', 'FAILED', 'CANCELLED'].includes(String(b.decision)) ? String(b.decision) : 'CANCELLED';
  const [o] = await adminDb.select().from(onlinePayments).where(and(eq(onlinePayments.reference, ref), eq(onlinePayments.connector, 'SIMULATOR')));
  if (!o) throw notFound();
  const [g] = o.gatewayId ? await adminDb.select().from(paymentGateways).where(eq(paymentGateways.id, o.gatewayId)) : [];
  if (!g || g.mode !== 'sandbox' || !config.paymentSandboxForFamilies) throw forbidden();
  if (o.status === 'PENDING') {
    await adminDb.update(onlinePayments).set({ providerData: { ...o.providerData, simulated: decision } }).where(eq(onlinePayments.id, o.id));
    await handleWebhook(g.id, g.webhookSecret, Buffer.from(JSON.stringify({ reference: ref })), {});
  }
  const back = config.parentsUrl || '';
  res.redirect(303, `${back}/frais?paiement=${ref}${decision === 'SUCCEEDED' ? '' : '&annule=1'}`);
});

