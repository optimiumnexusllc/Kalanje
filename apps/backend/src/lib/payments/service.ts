import crypto from 'node:crypto';
import { and, eq, lt, sql } from 'drizzle-orm';
import { adminDb, db, schema, withContext } from '../../db/index.js';
import { config } from '../../config.js';
import { decrypt, encrypt } from '../crypto.js';
import { badRequest, HttpError } from '../errors.js';
import { log } from '../logger.js';
import { CONNECTORS, ProviderError, computeFees, type GatewayCtx, type OpView, type PayMethod, PAY_METHODS } from './connectors.js';
import { recordPayment } from '../../routes/fees.js';

const { paymentGateways, onlinePayments, paymentEvents, students, schools } = schema;
type Gateway = typeof paymentGateways.$inferSelect;
type Online = typeof onlinePayments.$inferSelect;

/** Exécute un traitement de fond dans le contexte d'un établissement (RLS active, sans utilisateur). */
export function runAsSystem<T>(schoolId: string, fn: () => Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    withContext({ userId: '', role: 'SUPER_ADMIN', tenantIds: [schoolId] }, (finish) => {
      fn().then(async (v) => { if (await finish(true)) resolve(v); else reject(new Error('Validation de la transaction impossible')); }, async (e) => { await finish(false); reject(e); });
    }).catch(reject);
  });
}

export const isoCurrency = (c: string | undefined) => (!c || /^F?CFA$/i.test(c) ? 'XOF' : c.toUpperCase());

export function gatewayCtx(g: Gateway): GatewayCtx {
  let credentials: Record<string, string> = {};
  if (g.credentialsEnc) try { credentials = JSON.parse(decrypt(g.credentialsEnc)); } catch { credentials = {}; }
  return { mode: g.mode, credentials, options: g.settings.options ?? {} };
}

/** Identifiants affichés masqués : jamais de secret en clair hors du serveur. */
export function publicGateway(g: Gateway) {
  const c = CONNECTORS[g.connector];
  const { credentials } = gatewayCtx(g);
  const masked = Object.fromEntries((c?.credentials ?? []).map((f) => {
    const v = credentials[f.key];
    if (!v) return [f.key, ''];
    return [f.key, f.type === 'secret' ? `••••${v.slice(-4)}` : v];
  }));
  const base = config.publicUrl || '';
  return {
    id: g.id, connector: g.connector, connectorName: c?.name ?? g.connector, label: g.label, enabled: g.enabled, mode: g.mode,
    settings: g.settings, credentials: masked, configured: (c?.credentials ?? []).filter((f) => f.required).every((f) => !!credentials[f.key]),
    webhookUrl: `${base}/api/public/pay/webhook/${g.id}/${g.webhookSecret}`,
    lastTestAt: g.lastTestAt, lastTestOk: g.lastTestOk, lastTestMessage: g.lastTestMessage, updatedAt: g.updatedAt,
  };
}

/** Fusionne les identifiants saisis : un champ vide ou masqué conserve la valeur enregistrée. */
export function mergeCredentials(g: Gateway | null, input: Record<string, string> | undefined, connector = g?.connector ?? '') {
  // Seuls les champs déclarés par le connecteur sont conservés
  const allowed = new Set((CONNECTORS[connector]?.credentials ?? []).map((f) => f.key));
  input = Object.fromEntries(Object.entries(input ?? {}).filter(([k]) => allowed.has(k)));
  const cur = g ? gatewayCtx(g).credentials : {};
  const next = { ...cur };
  for (const [k, v] of Object.entries(input ?? {})) {
    if (typeof v !== 'string' || v.startsWith('••••')) continue;
    if (v === '') continue;
    next[k] = v.trim();
  }
  for (const [k, v] of Object.entries(input ?? {})) if (v === null) delete next[k];
  return Object.keys(next).length ? encrypt(JSON.stringify(next)) : null;
}
export const newWebhookSecret = () => crypto.randomBytes(24).toString('base64url');

/** Moyens de paiement proposés aux familles d'un établissement (passerelles actives et configurées). */
export async function offerFor(schoolId: string, opts: { includeSandbox?: boolean } = {}) {
  // Les paiements en ligne exigent Internet et une URL de notification publique : jamais depuis une instance locale
  if (config.nodeRole === 'edge') return [];
  const sandboxOk = opts.includeSandbox || config.paymentSandboxForFamilies;
  const gws = (await db.select().from(paymentGateways).where(and(eq(paymentGateways.schoolId, schoolId), eq(paymentGateways.enabled, true))))
    .filter((g) => g.mode === 'live' || sandboxOk);
  const out: { gatewayId: string; gateway: string; connector: string; method: PayMethod; label: string; color: string; hint: string; sandbox: boolean;
    feePolicy: string; feePercent: number; feeFixed: number; minAmount: number; maxAmount: number | null; allowPartial: boolean; position: number }[] = [];
  for (const g of gws) {
    const c = CONNECTORS[g.connector];
    if (!c || !publicGateway(g).configured) continue;
    const methods = (g.settings.methods?.length ? g.settings.methods : c.methods).filter((m): m is PayMethod => (c.methods as string[]).includes(m));
    for (const m of methods) {
      // Un moyen n'est proposé qu'une fois : la passerelle la mieux classée l'emporte
      const pos = g.settings.position ?? 50;
      const prev = out.findIndex((o) => o.method === m);
      if (prev >= 0 && out[prev].position <= pos) continue;
      if (prev >= 0) out.splice(prev, 1);
      out.push({ gatewayId: g.id, gateway: g.label, connector: g.connector, method: m, ...PAY_METHODS[m], sandbox: g.mode === 'sandbox',
        feePolicy: g.settings.feePolicy ?? 'ABSORB', feePercent: g.settings.feePercent ?? 0, feeFixed: g.settings.feeFixed ?? 0,
        minAmount: g.settings.minAmount ?? 100, maxAmount: g.settings.maxAmount ?? null, allowPartial: g.settings.allowPartial ?? true, position: pos });
    }
  }
  return out.sort((a, b) => a.position - b.position || a.label.localeCompare(b.label));
}

/** URL de page de paiement acceptable : https (http toléré en bac à sable) ou chemin relatif du simulateur. */
export function safeCheckoutUrl(u: string, mode: 'sandbox' | 'live') {
  if (u.startsWith('/') && !u.startsWith('//')) return true;
  try { const p = new URL(u).protocol; return p === 'https:' || (mode === 'sandbox' && p === 'http:'); } catch { return false; }
}
const opView = (o: Online): OpView => ({ reference: o.reference, providerRef: o.providerRef, amount: o.amount, total: o.total, currency: o.currency, providerData: o.providerData });
export const newReference = () => `KJ${Date.now().toString(36).toUpperCase()}${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
const signSim = (ref: string) => crypto.createHmac('sha256', config.jwtSecret).update(`sim:${ref}`).digest('base64url').slice(0, 32);
export const simulatorToken = signSim;

/** Démarre un paiement : enregistrement local puis création de la demande chez l'opérateur. */
export async function startPayment(input: {
  schoolId: string; studentId: string; studentName: string; feeItemId: string | null; feeLabel: string; payerId: string; payerName: string;
  payerEmail: string | null; payerPhone: string | null; amount: number; method: PayMethod; gatewayId: string; currency: string;
}) {
  const [g] = await db.select().from(paymentGateways).where(and(eq(paymentGateways.id, input.gatewayId), eq(paymentGateways.schoolId, input.schoolId), eq(paymentGateways.enabled, true)));
  const c = g && CONNECTORS[g.connector];
  if (!g || !c) throw badRequest('Moyen de paiement indisponible');
  const offer = (await offerFor(input.schoolId)).find((o) => o.gatewayId === g.id && o.method === input.method);
  if (!offer) throw badRequest('Moyen de paiement non proposé par l’établissement');
  if (input.amount < offer.minAmount) throw badRequest(`Montant minimum : ${offer.minAmount} FCFA`);
  if (offer.maxAmount && input.amount > offer.maxAmount) throw badRequest(`Montant maximum : ${offer.maxAmount} FCFA`);
  const fees = computeFees(input.amount, g.settings);
  const reference = newReference();
  const expires = new Date(Date.now() + (g.settings.expiryMinutes ?? 30) * 60_000);
  const [op] = await db.insert(onlinePayments).values({
    schoolId: input.schoolId, studentId: input.studentId, feeItemId: input.feeItemId, payerId: input.payerId, gatewayId: g.id,
    method: input.method, connector: g.connector, reference, amount: input.amount, fees, total: input.amount + fees, currency: input.currency,
    payerPhone: input.payerPhone, expiresAt: expires,
  }).returning();
  const api = config.publicUrl || '';
  const back = config.parentsUrl || api;
  try {
    const r = await c.createCheckout(gatewayCtx(g), {
      reference, amount: op.total, currency: op.currency, method: input.method, payerPhone: input.payerPhone, payerName: input.payerName, payerEmail: input.payerEmail,
      description: `${input.feeLabel} — ${input.studentName}`.slice(0, 120),
      notifyUrl: `${api}/api/public/pay/webhook/${g.id}/${g.webhookSecret}`,
      returnUrl: `${back}/frais?paiement=${reference}`, cancelUrl: `${back}/frais?paiement=${reference}&annule=1`,
      simulatorUrl: `${api}/api/public/pay/simulator/${reference}?t=${signSim(reference)}`,
    });
    // L'URL renvoyée par l'opérateur est ouverte dans le navigateur du parent : jamais de javascript:, data:…
    if (r.checkoutUrl && !safeCheckoutUrl(r.checkoutUrl, g.mode)) throw new ProviderError('Page de paiement renvoyée par l’opérateur refusée');
    const [upd] = await db.update(onlinePayments).set({ providerRef: r.providerRef ?? null, checkoutUrl: r.checkoutUrl ?? null,
      providerData: { ...(r.data ?? {}), instructions: r.instructions ?? null }, updatedAt: new Date() }).where(eq(onlinePayments.id, op.id)).returning();
    await db.insert(paymentEvents).values({ schoolId: input.schoolId, onlinePaymentId: op.id, gatewayId: g.id, kind: 'CREATED', payload: { providerRef: r.providerRef ?? null } });
    return { ...upd, instructions: r.instructions ?? null };
  } catch (e) {
    const msg = e instanceof ProviderError ? e.message : 'Opérateur indisponible, réessayez plus tard';
    await db.update(onlinePayments).set({ status: 'FAILED', failureReason: msg, updatedAt: new Date() }).where(eq(onlinePayments.id, op.id));
    await db.insert(paymentEvents).values({ schoolId: input.schoolId, onlinePaymentId: op.id, gatewayId: g.id, kind: 'CREATE_FAILED', payload: { error: msg } });
    if (!(e instanceof ProviderError)) log('error', 'paiement en ligne', { error: String(e) });
    // La transaction de la requête doit être validée pour garder la trace de l'échec : réponse 200 avec statut FAILED
    return { ...op, status: 'FAILED' as const, failureReason: msg, instructions: null };
  }
}

/**
 * Vérifie le statut d'un paiement auprès de l'opérateur (serveur à serveur) et applique le résultat.
 * Idempotent : un paiement déjà réussi n'émet jamais un second reçu (verrou de ligne + statut).
 */
export async function reconcile(id: string, source: string): Promise<Online> {
  const [cur] = await adminDb.select().from(onlinePayments).where(eq(onlinePayments.id, id));
  if (!cur) throw new HttpError(404, 'Paiement introuvable');
  if (cur.status !== 'PENDING') return cur;
  const [g] = cur.gatewayId ? await adminDb.select().from(paymentGateways).where(eq(paymentGateways.id, cur.gatewayId)) : [];
  const c = g && CONNECTORS[g.connector];
  if (!g || !c) return cur;
  let result: Awaited<ReturnType<typeof c.fetchStatus>>;
  try {
    result = await c.fetchStatus(gatewayCtx(g), opView(cur));
  } catch (e) {
    await adminDb.insert(paymentEvents).values({ schoolId: cur.schoolId, onlinePaymentId: cur.id, gatewayId: g.id, kind: 'CHECK_FAILED', payload: { source, error: (e as Error).message } });
    return cur;
  }
  if (result.status === 'PENDING' && cur.expiresAt < new Date(Date.now() - 6 * 3600_000)) result = { status: 'EXPIRED', reason: 'Délai de paiement dépassé' };
  if (result.status === 'PENDING') return cur;

  return runAsSystem(cur.schoolId, async () => {
    // Verrou de ligne : deux vérifications simultanées (webhook + retour navigateur) ne finalisent qu'une fois
    const [op] = await db.select().from(onlinePayments).where(eq(onlinePayments.id, id)).for('update');
    if (!op || op.status !== 'PENDING') return op;
    let paymentId: string | null = null;
    if (result.status === 'SUCCEEDED') {
      const [st] = await db.select().from(students).where(eq(students.id, op.studentId));
      const method = op.method === 'CARD' ? 'CARTE' as const : op.method === 'BANK' ? 'VIREMENT' as const : 'MOBILE_MONEY' as const;
      const { payment } = await recordPayment({ schoolId: op.schoolId, studentId: op.studentId, feeItemId: op.feeItemId, amount: op.amount, method,
        operator: method === 'MOBILE_MONEY' ? op.method : null, reference: `${op.reference}${result.providerRef ? ` / ${result.providerRef}` : ''}`.slice(0, 100),
        recordedBy: op.payerId }, st);
      paymentId = payment.id;
    }
    const [upd] = await db.update(onlinePayments).set({
      status: result.status, paymentId, failureReason: result.reason ?? null, completedAt: new Date(), updatedAt: new Date(),
      providerData: { ...op.providerData, ...(result.data ?? {}), providerTxn: result.providerRef ?? null },
    }).where(eq(onlinePayments.id, id)).returning();
    await db.insert(paymentEvents).values({ schoolId: op.schoolId, onlinePaymentId: op.id, gatewayId: op.gatewayId, kind: result.status, payload: { source, reason: result.reason ?? null } });
    await db.insert(schema.auditLogs).values({ schoolId: op.schoolId, action: `ONLINE_PAYMENT_${result.status}`, entity: 'online_payment', entityId: op.id,
      after: { reference: op.reference, amount: op.amount, method: op.method, paymentId, source } as never });
    return upd;
  });
}

/** Notification reçue d'un opérateur : journalisée, puis simple déclencheur d'une vérification serveur. */
export async function handleWebhook(gatewayId: string, secret: string, raw: Buffer, headers: Record<string, string | string[] | undefined>) {
  const [g] = await adminDb.select().from(paymentGateways).where(eq(paymentGateways.id, gatewayId));
  const a = Buffer.from(secret), b = Buffer.from(g?.webhookSecret ?? '');
  if (!g || a.length !== b.length || !crypto.timingSafeEqual(a, b)) throw new HttpError(404, 'Inconnu');
  const c = CONNECTORS[g.connector];
  let body: Record<string, unknown> = {};
  const text = raw.toString('utf8');
  try { body = JSON.parse(text); } catch { body = Object.fromEntries(new URLSearchParams(text)); }
  const find = async (ref: string) => {
    const [o] = await adminDb.select().from(onlinePayments).where(and(eq(onlinePayments.reference, ref), eq(onlinePayments.gatewayId, g.id)));
    return o ? opView(o) : null;
  };
  const w = await c.parseWebhook(gatewayCtx(g), { raw, body, headers }, find);
  let op: Online | undefined;
  if (w.reference) [op] = await adminDb.select().from(onlinePayments).where(and(eq(onlinePayments.reference, w.reference), eq(onlinePayments.gatewayId, g.id)));
  if (!op && w.providerRef) [op] = await adminDb.select().from(onlinePayments).where(and(eq(onlinePayments.providerRef, w.providerRef), eq(onlinePayments.gatewayId, g.id)));
  await adminDb.insert(paymentEvents).values({ schoolId: g.schoolId, onlinePaymentId: op?.id ?? null, gatewayId: g.id, kind: 'WEBHOOK', signatureOk: w.signatureOk,
    payload: { reference: w.reference ?? null, keys: Object.keys(body).slice(0, 30) } });
  // Signature présente mais invalide : la notification est ignorée (la vérification périodique prendra le relais)
  if (w.signatureOk === false || !op) return { ok: true };
  await reconcile(op.id, 'webhook');
  return { ok: true };
}

/** Tâche périodique : vérifie les paiements en attente (notifications perdues) et clôt les demandes expirées. */
export async function reconcilePending() {
  const rows = await adminDb.select({ id: onlinePayments.id }).from(onlinePayments)
    .where(and(eq(onlinePayments.status, 'PENDING'), lt(onlinePayments.createdAt, new Date(Date.now() - 60_000)), sql`${onlinePayments.createdAt} > now() - interval '3 days'`)).limit(100);
  let done = 0;
  for (const r of rows) {
    const o = await reconcile(r.id, 'worker').catch(() => null);
    if (o && o.status !== 'PENDING') done++;
  }
  return { checked: rows.length, done };
}

/** Établissement et devise d'un élève (pour les montants envoyés aux opérateurs). */
export async function schoolCurrency(schoolId: string) {
  const [s] = await db.select({ settings: schools.settings }).from(schools).where(eq(schools.id, schoolId));
  return isoCurrency(s?.settings.currency);
}
