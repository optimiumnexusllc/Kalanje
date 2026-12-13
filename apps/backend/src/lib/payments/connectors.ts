import crypto from 'node:crypto';
import { safeEqual } from '../crypto.js';
import { BlockedUrlError, guardedFetch } from '../netguard.js';

/*
 * Connecteurs de paiement en ligne pour le Mali (mobile money, cartes, agrégateurs).
 *
 * Principe de sécurité commun : le retour du navigateur et la notification (webhook) ne font JAMAIS foi.
 * Ils ne servent qu'à déclencher une vérification serveur à serveur du statut auprès de l'opérateur
 * (fetchStatus) ; seul ce statut vérifié valide un paiement et émet un reçu.
 */

export type PayMethod = 'ORANGE_MONEY' | 'MOOV_MONEY' | 'WAVE' | 'SAMA_MONEY' | 'CARD' | 'BANK';
export const PAY_METHODS: Record<PayMethod, { label: string; color: string; hint: string }> = {
  ORANGE_MONEY: { label: 'Orange Money', color: '#FF7900', hint: 'Validation par code secret (#144#)' },
  MOOV_MONEY: { label: 'Moov Money', color: '#0066B3', hint: 'Moov Africa Malitel' },
  WAVE: { label: 'Wave', color: '#1DC8FF', hint: 'Application Wave ou QR code' },
  SAMA_MONEY: { label: 'Sama Money', color: '#00A651', hint: 'Portefeuille Sama' },
  CARD: { label: 'Carte bancaire', color: '#1F2937', hint: 'Visa, Mastercard, GIM-UEMOA' },
  BANK: { label: 'Virement / banque', color: '#475569', hint: 'Paiement bancaire en ligne' },
};

export interface FieldDef {
  key: string; label: string; type?: 'text' | 'secret' | 'select' | 'url' | 'textarea';
  required?: boolean; help?: string; placeholder?: string; options?: { value: string; label: string }[];
}

export interface GatewayCtx {
  mode: 'sandbox' | 'live';
  credentials: Record<string, string>;
  options: Record<string, string>;
}

export interface CheckoutInput {
  reference: string; amount: number; currency: string; description: string; method: string;
  payerPhone?: string | null; payerName: string; payerEmail?: string | null;
  notifyUrl: string; returnUrl: string; cancelUrl: string; simulatorUrl: string;
}
export interface CheckoutResult { providerRef?: string; checkoutUrl?: string; instructions?: string; data?: Record<string, unknown> }
export type ProviderStatus = 'PENDING' | 'SUCCEEDED' | 'FAILED' | 'EXPIRED' | 'CANCELLED';
export interface StatusResult { status: ProviderStatus; providerRef?: string; reason?: string; data?: Record<string, unknown> }
export interface OpView { reference: string; providerRef: string | null; amount: number; total: number; currency: string; providerData: Record<string, unknown> }
export interface WebhookInput { raw: Buffer; body: Record<string, unknown>; headers: Record<string, string | string[] | undefined> }
/** Ce que la notification permet d'établir : à quel paiement elle se rapporte, et si sa signature est valide. */
export interface WebhookResult { reference?: string; providerRef?: string; signatureOk: boolean | null }

export interface Connector {
  key: string; name: string; kind: 'OPERATOR' | 'AGGREGATOR' | 'GENERIC' | 'TEST';
  description: string; methods: PayMethod[]; docsUrl?: string; fees?: string;
  credentials: FieldDef[]; options: FieldDef[];
  createCheckout(ctx: GatewayCtx, i: CheckoutInput): Promise<CheckoutResult>;
  fetchStatus(ctx: GatewayCtx, op: OpView): Promise<StatusResult>;
  parseWebhook(ctx: GatewayCtx, w: WebhookInput, find: (ref: string) => Promise<OpView | null>): Promise<WebhookResult>;
  test(ctx: GatewayCtx): Promise<{ ok: boolean; message: string }>;
}

// ─── Outils HTTP ──────────────────────────────────────────────────
export class ProviderError extends Error {}
/** Point d'injection pour les tests (remplace fetch). */
export const http = { fetch: (url: string, init?: RequestInit) => fetch(url, init) };

async function call(url: string, init: RequestInit & { json?: unknown; form?: Record<string, string> } = {}) {
  const headers = new Headers(init.headers);
  let body = init.body;
  if (init.json !== undefined) { headers.set('Content-Type', 'application/json'); body = JSON.stringify(init.json); }
  if (init.form) { headers.set('Content-Type', 'application/x-www-form-urlencoded'); body = new URLSearchParams(init.form).toString(); }
  headers.set('Accept', 'application/json');
  let r: Response;
  try {
    r = await guardedFetch(url, { ...init, headers, body, signal: AbortSignal.timeout(20_000) }, {}, http.fetch);
  } catch (e) {
    if (e instanceof BlockedUrlError) throw new ProviderError(`URL refusée : ${e.message}`);
    throw new ProviderError(`Opérateur injoignable (${(e as Error).message})`);
  }
  if (r.status >= 300 && r.status < 400) throw new ProviderError(`Redirection refusée (HTTP ${r.status})`);
  const text = (await r.text()).slice(0, 1_000_000);
  let data: Record<string, unknown> = {};
  try { data = text ? JSON.parse(text) : {}; } catch { data = { raw: text.slice(0, 500) }; }
  return { ok: r.ok, status: r.status, data };
}
const need = (ctx: GatewayCtx, ...keys: string[]) => {
  const miss = keys.filter((k) => !ctx.credentials[k]);
  if (miss.length) throw new ProviderError(`Identifiants manquants : ${miss.join(', ')}`);
};
const str = (v: unknown) => (v === undefined || v === null ? '' : String(v));
/** Lecture d'un chemin « a.b.c » dans un objet JSON. */
export const pick = (o: unknown, path: string): unknown => path.split('.').filter(Boolean).reduce<unknown>((x, k) => (x && typeof x === 'object' ? (x as Record<string, unknown>)[k] : undefined), o);
const hmac = (algo: string, secret: string, data: string | Buffer) => crypto.createHmac(algo, secret).update(data).digest('hex');
const header = (h: WebhookInput['headers'], k: string) => { const v = h[k.toLowerCase()]; return Array.isArray(v) ? v[0] : v ?? ''; };

// ─── Simulateur (démonstration, formation, recette) ───────────────
const simulator: Connector = {
  key: 'SIMULATOR', name: 'Simulateur de paiement', kind: 'TEST', methods: ['ORANGE_MONEY', 'MOOV_MONEY', 'WAVE', 'SAMA_MONEY', 'CARD'],
  description: 'Parcours de paiement complet sans argent réel : idéal pour la démonstration, la formation des équipes et la recette. Désactivez-le en production.',
  credentials: [], options: [],
  async createCheckout(_ctx, i) {
    return { providerRef: `SIM-${i.reference}`, checkoutUrl: i.simulatorUrl, data: { simulated: 'PENDING' } };
  },
  async fetchStatus(_ctx, op) {
    const s = str(op.providerData.simulated);
    if (s === 'SUCCEEDED') return { status: 'SUCCEEDED', providerRef: op.providerRef ?? undefined };
    if (s === 'FAILED') return { status: 'FAILED', reason: 'Paiement refusé (simulation)' };
    if (s === 'CANCELLED') return { status: 'CANCELLED', reason: 'Paiement annulé par le payeur' };
    return { status: 'PENDING' };
  },
  async parseWebhook(_ctx, w) { return { reference: str(w.body.reference), signatureOk: null }; },
  async test() { return { ok: true, message: 'Simulateur opérationnel (aucun appel externe).' }; },
};

// ─── Orange Money Web Payment (Orange Developer) ──────────────────
// Jeton OAuth (Basic client_id:client_secret) → /webpayment (pay_token, payment_url, notif_token) → /transactionstatus.
const omTokens = new Map<string, { token: string; exp: number }>();
async function omToken(ctx: GatewayCtx) {
  need(ctx, 'clientId', 'clientSecret');
  const base = ctx.options.baseUrl || 'https://api.orange.com';
  const key = `${base}|${ctx.credentials.clientId}`;
  const c = omTokens.get(key);
  if (c && c.exp > Date.now() + 60_000) return c.token;
  const basic = Buffer.from(`${ctx.credentials.clientId}:${ctx.credentials.clientSecret}`).toString('base64');
  const r = await call(`${base}/oauth/v3/token`, { method: 'POST', headers: { Authorization: `Basic ${basic}` }, form: { grant_type: 'client_credentials' } });
  if (!r.ok || !r.data.access_token) throw new ProviderError(`Orange Money : authentification refusée (${r.status})`);
  omTokens.set(key, { token: str(r.data.access_token), exp: Date.now() + Number(r.data.expires_in ?? 3600) * 1000 });
  return str(r.data.access_token);
}
const omPath = (ctx: GatewayCtx) => `${ctx.options.baseUrl || 'https://api.orange.com'}/orange-money-webpay/${ctx.mode === 'sandbox' ? 'dev' : ctx.options.country || 'ml'}/v1`;
const omCurrency = (ctx: GatewayCtx, c: string) => (ctx.mode === 'sandbox' ? 'OUV' : c);
const orangeMoney: Connector = {
  key: 'ORANGE_MONEY', name: 'Orange Money (Web Payment)', kind: 'OPERATOR', methods: ['ORANGE_MONEY'],
  description: 'API officielle « Orange Money Web Payment » d’Orange Developer. Le parent est redirigé vers la page Orange Money et valide avec son code secret.',
  docsUrl: 'https://developer.orange.com/apis/om-webpay', fees: 'Selon contrat marchand Orange Mali',
  credentials: [
    { key: 'clientId', label: 'Client ID', required: true },
    { key: 'clientSecret', label: 'Client secret', type: 'secret', required: true },
    { key: 'merchantKey', label: 'Clé marchand (merchant key)', type: 'secret', required: true },
  ],
  options: [
    { key: 'country', label: 'Code pays de l’API', placeholder: 'ml', help: 'Fourni par Orange avec l’accès production (sandbox : « dev »).' },
    { key: 'baseUrl', label: 'URL de l’API', type: 'url', placeholder: 'https://api.orange.com' },
  ],
  async createCheckout(ctx, i) {
    need(ctx, 'merchantKey');
    const token = await omToken(ctx);
    const r = await call(`${omPath(ctx)}/webpayment`, {
      method: 'POST', headers: { Authorization: `Bearer ${token}` },
      json: { merchant_key: ctx.credentials.merchantKey, currency: omCurrency(ctx, i.currency), order_id: i.reference, amount: i.amount,
        return_url: i.returnUrl, cancel_url: i.cancelUrl, notif_url: i.notifyUrl, lang: 'fr', reference: i.description.slice(0, 30) },
    });
    if (!r.ok || !r.data.payment_url) throw new ProviderError(`Orange Money : ${str(r.data.message || r.data.description) || `erreur ${r.status}`}`);
    return { providerRef: str(r.data.pay_token), checkoutUrl: str(r.data.payment_url), data: { payToken: r.data.pay_token, notifToken: r.data.notif_token } };
  },
  async fetchStatus(ctx, op) {
    const token = await omToken(ctx);
    const r = await call(`${omPath(ctx)}/transactionstatus`, {
      method: 'POST', headers: { Authorization: `Bearer ${token}` },
      json: { order_id: op.reference, amount: op.total, pay_token: str(op.providerData.payToken) },
    });
    if (!r.ok) throw new ProviderError(`Orange Money : statut indisponible (${r.status})`);
    const s = str(r.data.status).toUpperCase();
    const map: Record<string, ProviderStatus> = { SUCCESS: 'SUCCEEDED', FAILED: 'FAILED', EXPIRED: 'EXPIRED', INITIATED: 'PENDING', PENDING: 'PENDING' };
    return { status: map[s] ?? 'PENDING', providerRef: str(r.data.txnid) || undefined, reason: s === 'FAILED' ? 'Refusé par Orange Money' : undefined, data: { txnid: r.data.txnid } };
  },
  async parseWebhook(_ctx, w, find) {
    // Orange renvoie { status, notif_token, txnid } : le notif_token doit être celui reçu à la création.
    const ref = str(w.body.order_id) || str(w.body.reference);
    const op = ref ? await find(ref) : null;
    const tok = str(w.body.notif_token), want = op ? str(op.providerData.notifToken) : '';
    return { reference: op?.reference, signatureOk: !!(tok && want && safeEqual(tok, want)) };
  },
  async test(ctx) { await omToken(ctx); return { ok: true, message: 'Authentification Orange réussie (jeton OAuth obtenu).' }; },
};

// ─── Wave Checkout API ────────────────────────────────────────────
const waveBase = (ctx: GatewayCtx) => ctx.options.baseUrl || 'https://api.wave.com';
function waveHeaders(ctx: GatewayCtx, body: string) {
  const h: Record<string, string> = { Authorization: `Bearer ${ctx.credentials.apiKey}` };
  // Signature des requêtes sortantes (si activée pour la clé API) : t=<horodatage>,v1=HMAC-SHA256(secret, t + corps)
  if (ctx.credentials.requestSigningSecret) {
    const t = Math.floor(Date.now() / 1000).toString();
    h['Wave-Signature'] = `t=${t},v1=${hmac('sha256', ctx.credentials.requestSigningSecret, t + body)}`;
  }
  return h;
}
const wave: Connector = {
  key: 'WAVE', name: 'Wave (Checkout API)', kind: 'OPERATOR', methods: ['WAVE'],
  description: 'API Checkout de Wave Mali : le parent paie depuis l’application Wave (lien ou QR code). Notifications signées HMAC-SHA256.',
  docsUrl: 'https://docs.wave.com/checkout', fees: '1 % (tarif marchand Wave)',
  credentials: [
    { key: 'apiKey', label: 'Clé API (wave_ml_prod_…)', type: 'secret', required: true },
    { key: 'webhookSecret', label: 'Secret des webhooks', type: 'secret', help: 'Vérifie la signature « Wave-Signature » des notifications.' },
    { key: 'requestSigningSecret', label: 'Secret de signature des requêtes', type: 'secret', help: 'Uniquement si la signature est activée sur la clé API.' },
  ],
  options: [{ key: 'baseUrl', label: 'URL de l’API', type: 'url', placeholder: 'https://api.wave.com' }],
  async createCheckout(ctx, i) {
    need(ctx, 'apiKey');
    const json = { amount: String(i.amount), currency: i.currency, client_reference: i.reference, success_url: i.returnUrl, error_url: i.cancelUrl };
    const body = JSON.stringify(json);
    const r = await call(`${waveBase(ctx)}/v1/checkout/sessions`, { method: 'POST', headers: { ...waveHeaders(ctx, body), 'Content-Type': 'application/json' }, body });
    if (!r.ok || !r.data.wave_launch_url) throw new ProviderError(`Wave : ${str(r.data.message) || `erreur ${r.status}`}`);
    return { providerRef: str(r.data.id), checkoutUrl: str(r.data.wave_launch_url), data: { sessionId: r.data.id } };
  },
  async fetchStatus(ctx, op) {
    need(ctx, 'apiKey');
    const r = await call(`${waveBase(ctx)}/v1/checkout/sessions/${encodeURIComponent(op.providerRef ?? '')}`, { headers: waveHeaders(ctx, '') });
    if (!r.ok) throw new ProviderError(`Wave : statut indisponible (${r.status})`);
    const pay = str(r.data.payment_status), co = str(r.data.checkout_status);
    if (pay === 'succeeded') {
      if (Number(r.data.amount) < op.total) return { status: 'FAILED', reason: 'Montant reçu inférieur au montant attendu' };
      return { status: 'SUCCEEDED', providerRef: str(r.data.transaction_id) || op.providerRef || undefined, data: { transactionId: r.data.transaction_id } };
    }
    if (pay === 'cancelled') return { status: 'CANCELLED', reason: 'Paiement annulé' };
    if (co === 'expired') return { status: 'EXPIRED', reason: 'Session Wave expirée' };
    return { status: 'PENDING' };
  },
  async parseWebhook(ctx, w) {
    const data = (w.body.data ?? {}) as Record<string, unknown>;
    let signatureOk: boolean | null = null;
    if (ctx.credentials.webhookSecret) {
      // En-tête : t=<horodatage>,v1=<hmac>[,v1=<hmac>] — HMAC-SHA256(secret, t + corps brut) ; fraîcheur 5 minutes
      const parts = header(w.headers, 'wave-signature').split(',').map((x) => x.split('='));
      const t = parts.find(([k]) => k === 't')?.[1] ?? '';
      const sigs = parts.filter(([k]) => k === 'v1').map(([, v]) => v);
      const expected = hmac('sha256', ctx.credentials.webhookSecret, Buffer.concat([Buffer.from(t), w.raw]));
      signatureOk = !!t && Math.abs(Date.now() / 1000 - Number(t)) < 300 && sigs.some((s) => safeEqual(s, expected));
    }
    return { reference: str(data.client_reference) || undefined, providerRef: str(data.id) || undefined, signatureOk };
  },
  async test(ctx) {
    need(ctx, 'apiKey');
    const r = await call(`${waveBase(ctx)}/v1/checkout/sessions/search?client_reference=kalanje-test-connexion`, { headers: waveHeaders(ctx, '') });
    if (r.status === 401 || r.status === 403) return { ok: false, message: 'Clé API Wave refusée.' };
    return r.ok ? { ok: true, message: 'Clé API Wave acceptée.' } : { ok: false, message: `Wave a répondu ${r.status}.` };
  },
};

// ─── CinetPay (Orange Money ML, Moov Money ML, Wave, cartes) ──────
const cinetBase = (ctx: GatewayCtx) => ctx.options.baseUrl || 'https://api-checkout.cinetpay.com';
const cinetpay: Connector = {
  key: 'CINETPAY', name: 'CinetPay', kind: 'AGGREGATOR', methods: ['ORANGE_MONEY', 'MOOV_MONEY', 'WAVE', 'CARD'],
  description: 'Agrégateur ouest-africain : un seul contrat pour Orange Money Mali, Moov Money Mali, Wave et les cartes Visa/Mastercard.',
  docsUrl: 'https://docs.cinetpay.com', fees: '≈ 2,5 % + 100 FCFA',
  credentials: [
    { key: 'apiKey', label: 'Clé API (apikey)', type: 'secret', required: true },
    { key: 'siteId', label: 'Identifiant du site (site_id)', required: true },
    { key: 'secretKey', label: 'Clé secrète (signature x-token)', type: 'secret', help: 'Vérifie la signature HMAC des notifications.' },
  ],
  options: [
    { key: 'channels', label: 'Canaux proposés', type: 'select', options: [{ value: 'ALL', label: 'Tous' }, { value: 'MOBILE_MONEY', label: 'Mobile money' }, { value: 'CREDIT_CARD', label: 'Cartes' }] },
    { key: 'baseUrl', label: 'URL de l’API', type: 'url', placeholder: 'https://api-checkout.cinetpay.com' },
  ],
  async createCheckout(ctx, i) {
    need(ctx, 'apiKey', 'siteId');
    const r = await call(`${cinetBase(ctx)}/v2/payment`, { method: 'POST', json: {
      apikey: ctx.credentials.apiKey, site_id: ctx.credentials.siteId, transaction_id: i.reference, amount: i.amount, currency: i.currency,
      description: i.description.slice(0, 100), notify_url: i.notifyUrl, return_url: i.returnUrl, lang: 'fr',
      channels: ctx.options.channels || (i.method === 'CARD' ? 'CREDIT_CARD' : 'MOBILE_MONEY'),
      customer_name: i.payerName, customer_surname: i.payerName, customer_phone_number: i.payerPhone ?? undefined, customer_country: 'ML',
      metadata: i.reference,
    } });
    const d = (r.data.data ?? {}) as Record<string, unknown>;
    if (str(r.data.code) !== '201' || !d.payment_url) throw new ProviderError(`CinetPay : ${str(r.data.description || r.data.message) || `erreur ${r.status}`}`);
    return { providerRef: str(d.payment_token), checkoutUrl: str(d.payment_url) };
  },
  async fetchStatus(ctx, op) {
    need(ctx, 'apiKey', 'siteId');
    const r = await call(`${cinetBase(ctx)}/v2/payment/check`, { method: 'POST', json: { apikey: ctx.credentials.apiKey, site_id: ctx.credentials.siteId, transaction_id: op.reference } });
    const d = (r.data.data ?? {}) as Record<string, unknown>;
    const s = str(d.status);
    if (s === 'ACCEPTED') {
      if (Number(d.amount) < op.total) return { status: 'FAILED', reason: 'Montant reçu inférieur au montant attendu' };
      return { status: 'SUCCEEDED', providerRef: str(d.operator_id) || undefined, data: { paymentMethod: d.payment_method } };
    }
    if (s === 'REFUSED') return { status: 'FAILED', reason: str(r.data.message) || 'Paiement refusé' };
    if (s === 'CANCELED' || s === 'CANCELLED') return { status: 'CANCELLED', reason: 'Paiement annulé' };
    return { status: 'PENDING' };
  },
  async parseWebhook(ctx, w) {
    let signatureOk: boolean | null = null;
    if (ctx.credentials.secretKey) {
      // x-token = HMAC-SHA256 de la concaténation des champs, dans l'ordre documenté par CinetPay
      const f = ['cpm_site_id', 'cpm_trans_id', 'cpm_trans_date', 'cpm_amount', 'cpm_currency', 'signature', 'payment_method', 'cel_phone_num',
        'cpm_phone_prefixe', 'cpm_language', 'cpm_version', 'cpm_payment_config', 'cpm_page_action', 'cpm_custom', 'cpm_designation', 'cpm_error_message'];
      const expected = hmac('sha256', ctx.credentials.secretKey, f.map((k) => str(w.body[k])).join(''));
      const got = header(w.headers, 'x-token');
      signatureOk = !!got && safeEqual(got, expected);
    }
    return { reference: str(w.body.cpm_trans_id) || undefined, signatureOk };
  },
  async test(ctx) {
    need(ctx, 'apiKey', 'siteId');
    const r = await call(`${cinetBase(ctx)}/v2/payment/check`, { method: 'POST', json: { apikey: ctx.credentials.apiKey, site_id: ctx.credentials.siteId, transaction_id: 'kalanje-test-connexion' } });
    const code = str(r.data.code);
    // 627 = transaction inconnue : les identifiants sont valides
    if (code === '608' || code === '609' || r.status === 401) return { ok: false, message: `Identifiants CinetPay refusés (${str(r.data.message)}).` };
    return { ok: true, message: `CinetPay joignable, identifiants acceptés${code ? ` (code ${code})` : ''}.` };
  },
};

// ─── PayDunya ─────────────────────────────────────────────────────
const pdBase = (ctx: GatewayCtx) => ctx.options.baseUrl || (ctx.mode === 'sandbox' ? 'https://app.paydunya.com/sandbox-api/v1' : 'https://app.paydunya.com/api/v1');
const pdHeaders = (ctx: GatewayCtx) => ({ 'PAYDUNYA-MASTER-KEY': ctx.credentials.masterKey, 'PAYDUNYA-PRIVATE-KEY': ctx.credentials.privateKey, 'PAYDUNYA-TOKEN': ctx.credentials.token });
const paydunya: Connector = {
  key: 'PAYDUNYA', name: 'PayDunya', kind: 'AGGREGATOR', methods: ['ORANGE_MONEY', 'MOOV_MONEY', 'WAVE', 'CARD'],
  description: 'Agrégateur couvrant Orange Money, Moov Money, Wave et les cartes bancaires au Mali, avec page de paiement hébergée.',
  docsUrl: 'https://developers.paydunya.com', fees: '≈ 3 %',
  credentials: [
    { key: 'masterKey', label: 'Clé principale (master key)', type: 'secret', required: true },
    { key: 'privateKey', label: 'Clé privée', type: 'secret', required: true },
    { key: 'token', label: 'Jeton (token)', type: 'secret', required: true },
  ],
  options: [{ key: 'storeName', label: 'Nom affiché sur la page de paiement' }, { key: 'baseUrl', label: 'URL de l’API', type: 'url' }],
  async createCheckout(ctx, i) {
    need(ctx, 'masterKey', 'privateKey', 'token');
    const r = await call(`${pdBase(ctx)}/checkout-invoice/create`, { method: 'POST', headers: pdHeaders(ctx), json: {
      invoice: { total_amount: i.amount, description: i.description },
      store: { name: ctx.options.storeName || 'Kalanjɛ' },
      actions: { callback_url: i.notifyUrl, return_url: i.returnUrl, cancel_url: i.cancelUrl },
      custom_data: { reference: i.reference },
    } });
    if (str(r.data.response_code) !== '00') throw new ProviderError(`PayDunya : ${str(r.data.response_text) || `erreur ${r.status}`}`);
    return { providerRef: str(r.data.token), checkoutUrl: str(r.data.response_text) };
  },
  async fetchStatus(ctx, op) {
    const r = await call(`${pdBase(ctx)}/checkout-invoice/confirm/${encodeURIComponent(op.providerRef ?? '')}`, { headers: pdHeaders(ctx) });
    const s = str(r.data.status);
    const amt = Number(pick(r.data, 'invoice.total_amount'));
    if (s === 'completed') return amt && amt < op.total ? { status: 'FAILED', reason: 'Montant incohérent' } : { status: 'SUCCEEDED', providerRef: op.providerRef ?? undefined };
    if (s === 'cancelled') return { status: 'CANCELLED', reason: 'Paiement annulé' };
    if (s === 'failed') return { status: 'FAILED', reason: str(r.data.fail_reason) || 'Paiement échoué' };
    return { status: 'PENDING' };
  },
  async parseWebhook(ctx, w) {
    // PayDunya envoie data[hash] = SHA-512 de la clé principale
    const d = (w.body.data ?? w.body) as Record<string, unknown>;
    const want = crypto.createHash('sha512').update(ctx.credentials.masterKey ?? '').digest('hex');
    return { reference: str(pick(d, 'custom_data.reference')) || undefined, providerRef: str(pick(d, 'invoice.token')) || undefined,
      signatureOk: !!d.hash && safeEqual(str(d.hash), want) };
  },
  async test(ctx) {
    need(ctx, 'masterKey', 'privateKey', 'token');
    const r = await call(`${pdBase(ctx)}/checkout-invoice/confirm/kalanje-test`, { headers: pdHeaders(ctx) });
    if (r.status === 401 || /invalid|incorrect/i.test(str(r.data.response_text))) return { ok: false, message: `Clés PayDunya refusées (${str(r.data.response_text)}).` };
    return { ok: true, message: 'PayDunya joignable, clés acceptées.' };
  },
};

// ─── Flutterwave (mobile money francophone, cartes) ───────────────
const flutterwave: Connector = {
  key: 'FLUTTERWAVE', name: 'Flutterwave', kind: 'AGGREGATOR', methods: ['ORANGE_MONEY', 'MOOV_MONEY', 'CARD'],
  description: 'Passerelle panafricaine : mobile money francophone (XOF) et cartes internationales — utile pour les familles de la diaspora.',
  docsUrl: 'https://developer.flutterwave.com', fees: 'Selon contrat',
  credentials: [
    { key: 'secretKey', label: 'Clé secrète (FLWSECK-…)', type: 'secret', required: true },
    { key: 'secretHash', label: 'Secret hash des webhooks', type: 'secret', help: 'Comparé à l’en-tête « verif-hash ».' },
  ],
  options: [{ key: 'paymentOptions', label: 'Moyens (payment_options)', placeholder: 'mobilemoneyfranco,card' }],
  async createCheckout(ctx, i) {
    need(ctx, 'secretKey');
    const r = await call('https://api.flutterwave.com/v3/payments', { method: 'POST', headers: { Authorization: `Bearer ${ctx.credentials.secretKey}` }, json: {
      tx_ref: i.reference, amount: i.amount, currency: i.currency, redirect_url: i.returnUrl,
      payment_options: ctx.options.paymentOptions || 'mobilemoneyfranco,card',
      customer: { email: i.payerEmail || 'famille@kalanje.com', phonenumber: i.payerPhone ?? undefined, name: i.payerName },
      customizations: { title: 'Frais de scolarité', description: i.description },
    } });
    const link = str(pick(r.data, 'data.link'));
    if (!r.ok || !link) throw new ProviderError(`Flutterwave : ${str(r.data.message) || `erreur ${r.status}`}`);
    return { checkoutUrl: link };
  },
  async fetchStatus(ctx, op) {
    const r = await call(`https://api.flutterwave.com/v3/transactions/verify_by_reference?tx_ref=${encodeURIComponent(op.reference)}`, { headers: { Authorization: `Bearer ${ctx.credentials.secretKey}` } });
    const d = (r.data.data ?? {}) as Record<string, unknown>;
    const s = str(d.status);
    if (s === 'successful') return Number(d.amount) < op.total || str(d.currency) !== op.currency ? { status: 'FAILED', reason: 'Montant ou devise incohérents' } : { status: 'SUCCEEDED', providerRef: str(d.id) };
    if (s === 'failed') return { status: 'FAILED', reason: str(d.processor_response) || 'Paiement échoué' };
    return { status: 'PENDING' };
  },
  async parseWebhook(ctx, w) {
    const got = header(w.headers, 'verif-hash');
    return { reference: str(pick(w.body, 'data.tx_ref')) || undefined,
      signatureOk: ctx.credentials.secretHash ? !!got && safeEqual(got, ctx.credentials.secretHash) : null };
  },
  async test(ctx) {
    need(ctx, 'secretKey');
    const r = await call('https://api.flutterwave.com/v3/balances/XOF', { headers: { Authorization: `Bearer ${ctx.credentials.secretKey}` } });
    return r.status === 401 ? { ok: false, message: 'Clé Flutterwave refusée.' } : { ok: true, message: 'Flutterwave joignable, clé acceptée.' };
  },
};

// ─── Passerelle HTTP générique (Moov Money, Sama Money, banques, agrégateurs locaux…) ──
const fill = (tpl: string, v: Record<string, string>) => tpl.replace(/\{\{(\w+)\}\}/g, (_, k: string) => v[k] ?? '');
function renderBody(tpl: string, v: Record<string, string>) {
  // Les valeurs sont échappées pour JSON : un nom contenant des guillemets ne casse pas le modèle
  const esc: Record<string, string> = Object.fromEntries(Object.entries(v).map(([k, x]) => [k, JSON.stringify(x).slice(1, -1)]));
  return fill(tpl, esc);
}
const generic: Connector = {
  key: 'GENERIC_HTTP', name: 'Passerelle HTTP générique', kind: 'GENERIC', methods: ['MOOV_MONEY', 'SAMA_MONEY', 'ORANGE_MONEY', 'WAVE', 'CARD', 'BANK'],
  description: 'Connectez n’importe quelle API de paiement (Moov Money / Moov Africa Malitel, Sama Money, banque, agrégateur local) sans développement : URL, modèle de requête, chemins de réponse et signature se règlent ici.',
  credentials: [
    { key: 'authValue', label: 'Valeur d’authentification', type: 'secret', help: 'Ex. « Bearer sk_live_… » ou une clé API.' },
    { key: 'hmacSecret', label: 'Secret HMAC des notifications', type: 'secret' },
  ],
  options: [
    { key: 'createUrl', label: 'URL de création du paiement', type: 'url', required: true, placeholder: 'https://api.operateur.ml/v1/payments' },
    { key: 'statusUrl', label: 'URL de vérification du statut', type: 'url', required: true, placeholder: 'https://api.operateur.ml/v1/payments/{{providerRef}}', help: 'Variables : {{reference}}, {{providerRef}}.' },
    { key: 'authHeader', label: 'En-tête d’authentification', placeholder: 'Authorization' },
    { key: 'bodyTemplate', label: 'Modèle du corps JSON', type: 'textarea', help: 'Variables : {{amount}} {{currency}} {{reference}} {{phone}} {{description}} {{notifyUrl}} {{returnUrl}} {{cancelUrl}} {{method}}' },
    { key: 'refPath', label: 'Chemin de l’identifiant opérateur', placeholder: 'data.id' },
    { key: 'checkoutPath', label: 'Chemin de l’URL de paiement', placeholder: 'data.payment_url', help: 'Vide pour un paiement « push » (validation sur le téléphone).' },
    { key: 'statusPath', label: 'Chemin du statut', placeholder: 'data.status' },
    { key: 'successValues', label: 'Valeurs « réussi »', placeholder: 'SUCCESS,SUCCESSFUL,COMPLETED' },
    { key: 'failedValues', label: 'Valeurs « échoué »', placeholder: 'FAILED,REJECTED,CANCELLED,EXPIRED' },
    { key: 'amountPath', label: 'Chemin du montant (contrôle)', placeholder: 'data.amount' },
    { key: 'webhookRefPath', label: 'Notification : chemin de la référence', placeholder: 'reference' },
    { key: 'signatureHeader', label: 'Notification : en-tête de signature', placeholder: 'X-Signature' },
    { key: 'pushInstructions', label: 'Consigne affichée au parent (paiement push)', placeholder: 'Validez la demande reçue sur votre téléphone avec votre code secret.' },
  ],
  async createCheckout(ctx, i) {
    if (!ctx.options.createUrl) throw new ProviderError('URL de création non configurée');
    const vars = { amount: String(i.amount), currency: i.currency, reference: i.reference, phone: i.payerPhone ?? '', description: i.description,
      notifyUrl: i.notifyUrl, returnUrl: i.returnUrl, cancelUrl: i.cancelUrl, method: i.method };
    const tpl = ctx.options.bodyTemplate || '{"amount":{{amount}},"currency":"{{currency}}","reference":"{{reference}}","phone":"{{phone}}","description":"{{description}}","callback_url":"{{notifyUrl}}","return_url":"{{returnUrl}}"}';
    const body = renderBody(tpl, vars);
    try { JSON.parse(body); } catch { throw new ProviderError('Modèle du corps JSON invalide'); }
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (ctx.credentials.authValue) headers[ctx.options.authHeader || 'Authorization'] = ctx.credentials.authValue;
    const r = await call(ctx.options.createUrl, { method: 'POST', headers, body });
    if (!r.ok) throw new ProviderError(`Passerelle : erreur ${r.status} ${str(r.data.message)}`.trim());
    const checkoutUrl = ctx.options.checkoutPath ? str(pick(r.data, ctx.options.checkoutPath)) : '';
    return { providerRef: str(pick(r.data, ctx.options.refPath || 'id')) || undefined, checkoutUrl: checkoutUrl || undefined,
      instructions: checkoutUrl ? undefined : ctx.options.pushInstructions || 'Validez la demande de paiement reçue sur votre téléphone avec votre code secret.' };
  },
  async fetchStatus(ctx, op) {
    if (!ctx.options.statusUrl) throw new ProviderError('URL de statut non configurée');
    const url = fill(ctx.options.statusUrl, { reference: encodeURIComponent(op.reference), providerRef: encodeURIComponent(op.providerRef ?? '') });
    const headers: Record<string, string> = {};
    if (ctx.credentials.authValue) headers[ctx.options.authHeader || 'Authorization'] = ctx.credentials.authValue;
    const r = await call(url, { headers });
    if (!r.ok) throw new ProviderError(`Passerelle : statut indisponible (${r.status})`);
    const s = str(pick(r.data, ctx.options.statusPath || 'status')).toUpperCase();
    const list = (v: string | undefined, d: string) => (v || d).split(',').map((x) => x.trim().toUpperCase()).filter(Boolean);
    if (list(ctx.options.successValues, 'SUCCESS,SUCCESSFUL,SUCCEEDED,COMPLETED,PAID').includes(s)) {
      if (ctx.options.amountPath && Number(pick(r.data, ctx.options.amountPath)) < op.total) return { status: 'FAILED', reason: 'Montant reçu inférieur au montant attendu' };
      return { status: 'SUCCEEDED' };
    }
    if (list(ctx.options.failedValues, 'FAILED,REJECTED,REFUSED,CANCELLED,CANCELED,EXPIRED').includes(s)) return { status: 'FAILED', reason: `Statut opérateur : ${s}` };
    return { status: 'PENDING' };
  },
  async parseWebhook(ctx, w) {
    let signatureOk: boolean | null = null;
    if (ctx.credentials.hmacSecret) {
      const got = header(w.headers, ctx.options.signatureHeader || 'x-signature').replace(/^sha256=/, '');
      signatureOk = !!got && safeEqual(got, hmac('sha256', ctx.credentials.hmacSecret, w.raw));
    }
    return { reference: str(pick(w.body, ctx.options.webhookRefPath || 'reference')) || undefined, signatureOk };
  },
  async test(ctx) {
    if (!ctx.options.createUrl || !ctx.options.statusUrl) return { ok: false, message: 'URL de création et URL de statut obligatoires.' };
    const u = fill(ctx.options.statusUrl, { reference: 'kalanje-test', providerRef: 'kalanje-test' });
    const headers: Record<string, string> = {};
    if (ctx.credentials.authValue) headers[ctx.options.authHeader || 'Authorization'] = ctx.credentials.authValue;
    const r = await call(u, { headers });
    if (r.status === 401 || r.status === 403) return { ok: false, message: `Authentification refusée (${r.status}).` };
    return { ok: true, message: `Passerelle joignable (HTTP ${r.status}).` };
  },
};

export const CONNECTORS: Record<string, Connector> = Object.fromEntries(
  [orangeMoney, wave, cinetpay, paydunya, flutterwave, generic, simulator].map((c) => [c.key, c]));

/** Catalogue public (sans fonctions) pour l'interface de paramétrage. */
export const catalog = () => Object.values(CONNECTORS).map(({ key, name, kind, description, methods, docsUrl, fees, credentials, options }) =>
  ({ key, name, kind, description, methods, docsUrl, fees, credentials, options }));

/** Frais facturés à la famille selon la politique de la passerelle. */
export function computeFees(amount: number, s: { feePolicy?: 'ABSORB' | 'PASS'; feePercent?: number; feeFixed?: number }) {
  if (s.feePolicy !== 'PASS') return 0;
  return Math.ceil(amount * (s.feePercent ?? 0) / 100 + (s.feeFixed ?? 0));
}
