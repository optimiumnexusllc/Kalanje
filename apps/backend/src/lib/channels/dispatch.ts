import crypto from 'node:crypto';
import { adminPool } from '../../db/index.js';
import { config } from '../../config.js';
import { decrypt } from '../crypto.js';
import { log } from '../logger.js';
import { sendEmail, sendPush, sendSms } from '../notify.js';
import { smsBranding } from '../branding.js';
import { getState } from '../sync.js';
import type { MessagingPolicy, NotifyPrefs, SchoolSettings } from '../../db/schema.js';
import { ADAPTERS, ChannelError, tg, type ChannelCfg, type ChannelKey } from './adapters.js';

/*
 * Acheminement des notifications : pour chaque type (absence, note, paiement…), une liste ordonnée de canaux
 * (push, WhatsApp, Telegram, Signal, SMS, e-mail), envoyés tous ou en cascade jusqu'au premier qui aboutit.
 * Les préférences du parent, ses liaisons de messageries, les heures de silence et un plafond de SMS par jour
 * s'appliquent. Le SMS lui-même passe par la première voie disponible : fournisseur Internet, téléphone Android
 * ou modem GSM local.
 */
export const NOTIF_TYPES = ['ATTENDANCE', 'GRADE', 'HOMEWORK', 'RESOURCE', 'ANNOUNCEMENT', 'MESSAGE', 'PAYMENT'] as const;
export type NotifType = (typeof NOTIF_TYPES)[number];
export const LOGICAL = ['PUSH', 'WHATSAPP', 'TELEGRAM', 'SIGNAL', 'SMS', 'EMAIL'] as const;
export type Logical = (typeof LOGICAL)[number];
export const SMS_TRANSPORTS = ['SMS_HTTP', 'SMS_ANDROID', 'SMS_MODEM'] as const;

export const DEFAULT_POLICY: Required<Omit<MessagingPolicy, 'quietHours'>> & { quietHours: MessagingPolicy['quietHours'] } = {
  routes: Object.fromEntries(NOTIF_TYPES.map((t) => [t, [...LOGICAL]])) as Record<NotifType, Logical[]>,
  strategy: Object.fromEntries(NOTIF_TYPES.map((t) => [t, 'ALL'])) as Record<NotifType, 'ALL' | 'FIRST'>,
  smsOnlyImportant: true,
  smsTransports: [...SMS_TRANSPORTS],
  quietHours: null,
  urgentTypes: ['ATTENDANCE', 'ANNOUNCEMENT'],
  dailySmsCap: 5,
  offlineRelay: true,
  relayAfterMinutes: 3,
};
export function effectivePolicy(s: SchoolSettings | null | undefined) {
  const p = s?.messaging ?? {};
  return {
    ...DEFAULT_POLICY, ...p,
    routes: { ...DEFAULT_POLICY.routes, ...(p.routes ?? {}) },
    strategy: { ...DEFAULT_POLICY.strategy, ...(p.strategy ?? {}) },
  };
}
type Policy = ReturnType<typeof effectivePolicy>;

const hm = (d: Date) => d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Bamako', hour12: false });
/** Heures de silence (heure de Bamako, éventuellement à cheval sur minuit). */
export function inQuietHours(q: MessagingPolicy['quietHours'], now = new Date()) {
  if (!q?.from || !q?.to || q.from === q.to) return false;
  const t = hm(now);
  return q.from < q.to ? t >= q.from && t < q.to : t >= q.from || t < q.to;
}

// ─── Configuration des canaux (établissement, sinon plateforme) ──
type Row = { id: string; school_id: string | null; channel: ChannelKey; enabled: boolean; node_id: string | null; config_enc: string | null; settings: Record<string, unknown> };
export const toCfg = (r: Row): ChannelCfg => {
  let cfg: Record<string, string> = {};
  if (r.config_enc) try { cfg = JSON.parse(decrypt(r.config_enc)); } catch { cfg = {}; }
  return { config: cfg, settings: r.settings ?? {} };
};
const nodeOk = (r: Row) => !r.node_id || r.node_id === config.nodeId;
/** Configuration active d'un canal pour un établissement : la sienne, sinon celle de la plateforme. */
export async function channelFor(schoolId: string | null, key: ChannelKey): Promise<(ChannelCfg & { id: string; scope: 'school' | 'platform' }) | null> {
  const r = await adminPool.query<Row>(`SELECT * FROM channel_configs WHERE channel = $1 AND enabled AND (school_id = $2 OR school_id IS NULL)
    ORDER BY school_id NULLS LAST`, [key, schoolId]);
  const row = r.rows.find(nodeOk);
  return row ? { ...toCfg(row), id: row.id, scope: row.school_id ? 'school' : 'platform' } : null;
}

export interface Target { userId: string; schoolId: string | null; phone: string | null; email: string | null; pushToken: string | null; prefs: NotifyPrefs; links: Record<string, string> }
export interface Message { notificationId: string | null; type: string; title: string; body: string; important: boolean; data?: Record<string, unknown> | null; studentId?: string | null }
type Outcome = { channel: string; status: 'SENT' | 'FAILED' | 'SKIPPED'; error?: string };

async function record(schoolId: string | null, m: Message, userId: string, o: Outcome) {
  await adminPool.query('INSERT INTO message_deliveries (school_id, notification_id, user_id, channel, status, error, node_id) VALUES ($1,$2,$3,$4,$5,$6,$7)',
    [schoolId, m.notificationId, userId, o.channel, o.status, o.error?.slice(0, 300) ?? null, config.nodeId]).catch(() => undefined);
}

async function smsToday(userId: string) {
  const r = await adminPool.query(`SELECT count(*)::int AS n FROM message_deliveries WHERE user_id = $1 AND channel LIKE 'SMS%' AND status = 'SENT' AND created_at > now() - interval '1 day'`, [userId]);
  return r.rows[0].n as number;
}

/** Envoi d'un SMS par la première voie qui fonctionne (fournisseur, téléphone Android, modem GSM). */
export async function sendSmsVia(schoolId: string | null, transports: readonly string[], to: string, text: string, sender?: string, only?: (k: string) => boolean): Promise<Outcome> {
  const errors: string[] = [];
  for (const t of transports) {
    if (only && !only(t)) continue;
    const c = await channelFor(schoolId, t as ChannelKey);
    try {
      if (c) { await ADAPTERS[t as ChannelKey].send({ ...c, settings: { ...c.settings, sender } }, to, { title: '', body: text, text }); return { channel: t, status: 'SENT' }; }
      // Passerelle de la plateforme définie à l'installation (variables SMS_*)
      if (t === 'SMS_HTTP' && config.nodeRole === 'central' && config.sms.provider === 'http' && config.sms.url) { await sendSms(to, text, sender); return { channel: 'SMS_HTTP', status: 'SENT' }; }
    } catch (e) { errors.push(`${t} : ${(e as Error).message}`); }
  }
  // Aucune voie configurée : mode démonstration de la plateforme (SMS journalisé, non envoyé)
  if (!errors.length && !only && config.nodeRole === 'central' && config.sms.provider !== 'http') { await sendSms(to, text, sender); return { channel: 'SMS_LOG', status: 'SENT' }; }
  return { channel: 'SMS', status: errors.length ? 'FAILED' : 'SKIPPED', error: errors.join(' | ') || 'Aucune voie SMS configurée' };
}

const smsText = (m: Message, signature?: string | null) => `${m.title} : ${m.body}${signature ? ` — ${signature}` : ''}`;

/** Achemine un message vers un destinataire selon la politique de son établissement. */
export async function deliver(t: Target, m: Message, policy: Policy, brand: Awaited<ReturnType<typeof smsBranding>>, pushQueue: { to: string; title: string; body: string; data: Record<string, unknown> }[]) {
  const type = (NOTIF_TYPES as readonly string[]).includes(m.type) ? (m.type as NotifType) : 'ANNOUNCEMENT';
  const route = policy.routes[type] ?? DEFAULT_POLICY.routes[type] ?? [...LOGICAL];
  const first = policy.strategy[type] === 'FIRST';
  const outcomes: Outcome[] = [];
  for (const ch of route) {
    let o: Outcome | null = null;
    try {
      if (ch === 'PUSH') {
        if (t.prefs.push && t.pushToken) { pushQueue.push({ to: t.pushToken, title: m.title, body: m.body, data: { ...m.data, type: m.type, studentId: m.studentId } }); o = { channel: 'PUSH', status: 'SENT' }; }
      } else if (ch === 'EMAIL') {
        if (t.prefs.email && t.email) { await sendEmail(t.email, m.title, `${m.body}${brand.emailSignature ? `\n\n--\n${brand.emailSignature}` : ''}`, brand.emailFromName); o = { channel: 'EMAIL', status: 'SENT' }; }
      } else if (ch === 'SMS') {
        if ((m.important || !policy.smsOnlyImportant) && t.prefs.sms && t.phone) {
          if (policy.dailySmsCap && (await smsToday(t.userId)) >= policy.dailySmsCap) o = { channel: 'SMS', status: 'SKIPPED', error: 'Plafond quotidien de SMS atteint' };
          else o = await sendSmsVia(t.schoolId, policy.smsTransports, t.phone, smsText(m, brand.signature), brand.sender);
        }
      } else {
        const key = ch as 'WHATSAPP' | 'TELEGRAM' | 'SIGNAL';
        const pref = t.prefs[key.toLowerCase() as 'whatsapp' | 'telegram' | 'signal'];
        const addr = t.links[key];
        if (pref !== false && addr) {
          const c = key === 'TELEGRAM' ? await telegramFor(t.schoolId, addr) : await channelFor(t.schoolId, key);
          if (c) {
            const to = key === 'TELEGRAM' ? addr.split(':')[1] : addr;
            const r = await ADAPTERS[key].send(c, to, { title: m.title, body: m.body, text: smsText(m) });
            o = { channel: key, status: r.ok ? 'SENT' : 'FAILED' };
          }
        }
      }
    } catch (e) { o = { channel: ch, status: 'FAILED', error: e instanceof ChannelError ? e.message : String(e) }; }
    if (!o) continue;
    outcomes.push(o);
    if (o.channel !== 'PUSH') await record(t.schoolId, m, t.userId, o);
    if (first && o.status === 'SENT') break;
  }
  return outcomes;
}

/** Bot Telegram correspondant à la liaison du parent (« <id du bot>:<conversation> »). */
async function telegramFor(schoolId: string | null, addr: string) {
  const botId = addr.split(':')[0];
  const r = await adminPool.query<Row>("SELECT * FROM channel_configs WHERE channel = 'TELEGRAM' AND enabled AND (school_id = $1 OR school_id IS NULL) ORDER BY school_id NULLS LAST", [schoolId]);
  for (const row of r.rows) { const c = toCfg(row); if (c.config.botToken?.split(':')[0] === botId) return c; }
  return null;
}

async function loadTargets(userIds: string[]) {
  const r = await adminPool.query(`SELECT u.id, u.school_id, u.phone, u.email, u.push_token, u.notify_prefs, u.is_active,
      coalesce((SELECT jsonb_object_agg(c.channel, c.address) FROM user_channels c WHERE c.user_id = u.id AND c.verified_at IS NOT NULL AND c.address IS NOT NULL), '{}') AS links
    FROM users u WHERE u.id = ANY($1)`, [userIds]);
  return new Map(r.rows.map((u) => [u.id as string, u]));
}

const policyCache = new Map<string, { p: Policy; at: number }>();
async function policyOf(schoolId: string | null) {
  const key = schoolId ?? '';
  const c = policyCache.get(key);
  if (c && Date.now() - c.at < 30_000) return c.p;
  const r = schoolId ? await adminPool.query('SELECT settings FROM schools WHERE id = $1', [schoolId]) : { rows: [] };
  const p = effectivePolicy(r.rows[0]?.settings);
  policyCache.set(key, { p, at: Date.now() });
  return p;
}
export const clearPolicyCache = () => policyCache.clear();

// ─── Envoi des notifications (serveur central) ───
export async function dispatchNotifications() {
  const client = await adminPool.connect();
  let rows: { id: string; user_id: string; title: string; body: string; type: string; student_id: string | null; data: Record<string, unknown> | null; sms: boolean; school_id: string | null }[] = [];
  try {
    await client.query('BEGIN');
    const r = await client.query(`
      SELECT n.id, n.user_id, n.title, n.body, n.type, n.student_id, n.data, n.sms, n.school_id
      FROM notifications n
      WHERE n.dispatched_at IS NULL AND n.relayed_by IS NULL AND n.created_at > now() - interval '3 days'
      ORDER BY n.created_at LIMIT 200 FOR UPDATE OF n SKIP LOCKED`);
    // Heures de silence : les messages non urgents attendent la fin de la plage
    const keep: typeof rows = [];
    for (const n of r.rows) {
      const p = await policyOf(n.school_id);
      if (inQuietHours(p.quietHours) && !p.urgentTypes.includes(n.type)) continue;
      keep.push(n);
    }
    rows = keep;
    if (rows.length) await client.query('UPDATE notifications SET dispatched_at = now() WHERE id = ANY($1)', [rows.map((x) => x.id)]);
    await client.query('COMMIT');
  } catch (e) { await client.query('ROLLBACK').catch(() => undefined); throw e; } finally { client.release(); }
  if (!rows.length) return 0;
  const users = await loadTargets([...new Set(rows.map((n) => n.user_id))]);
  const brands = new Map<string | null, Awaited<ReturnType<typeof smsBranding>>>();
  for (const sid of new Set(rows.map((n) => n.school_id))) brands.set(sid, await smsBranding(sid).catch(() => smsBranding(null)));
  const push: { to: string; title: string; body: string; data: Record<string, unknown> }[] = [];
  await Promise.allSettled(rows.map(async (n) => {
    const u = users.get(n.user_id);
    if (!u?.is_active) return;
    const t: Target = { userId: u.id, schoolId: n.school_id, phone: u.phone, email: u.email, pushToken: u.push_token, prefs: u.notify_prefs, links: u.links };
    await deliver(t, { notificationId: n.id, type: n.type, title: n.title, body: n.body, important: n.sms, data: n.data, studentId: n.student_id }, await policyOf(n.school_id), brands.get(n.school_id)!, push);
  }));
  await sendPush(push).catch((e) => log('warn', 'push non envoyées', { error: String(e) }));
  return rows.length;
}

// ─── Relais hors connexion (instance locale) ───
/**
 * Pendant une coupure d'Internet, l'instance locale prévient elle-même les familles des notifications urgentes
 * (absences, annonces importantes) par SMS via son modem GSM ou son téléphone Android. La notification est marquée
 * « relayée » : une fois la connexion rétablie, le serveur central ne l'envoie pas une seconde fois.
 */
export async function relayOffline(now = new Date()) {
  if (config.nodeRole !== 'edge') return { relayed: 0, reason: 'central' };
  const last = await getState(adminPool, 'last_success_at', '');
  const pushCursor = Number(await getState(adminPool, 'push_cursor'));
  const r = await adminPool.query(`
    SELECT n.id, n.user_id, n.title, n.body, n.type, n.sms, n.school_id, n.student_id
    FROM notifications n
    WHERE n.dispatched_at IS NULL AND n.relayed_by IS NULL AND n.created_at > now() - interval '1 day'
      AND EXISTS (SELECT 1 FROM sync_log l WHERE l.table_name = 'notifications' AND l.pk = n.id::text AND l.seq > $1 AND l.origin = $2)
    ORDER BY n.created_at LIMIT 100`, [pushCursor, config.nodeId]);
  let relayed = 0;
  for (const n of r.rows) {
    const p = await policyOf(n.school_id);
    if (!p.offlineRelay) continue;
    const offlineFor = last ? (now.getTime() - new Date(last).getTime()) / 60_000 : Infinity;
    if (offlineFor < p.relayAfterMinutes) continue;
    if (!n.sms && !p.urgentTypes.includes(n.type)) continue;
    const u = (await loadTargets([n.user_id])).get(n.user_id);
    if (!u?.is_active || !u.phone || !u.notify_prefs.sms) continue;
    const brand = await smsBranding(n.school_id).catch(() => smsBranding(null));
    const m: Message = { notificationId: n.id, type: n.type, title: n.title, body: n.body, important: true };
    // Uniquement les voies locales : le fournisseur SMS Internet est injoignable
    const o = await sendSmsVia(n.school_id, p.smsTransports, u.phone, smsText(m, brand.signature), brand.sender, (k) => k === 'SMS_MODEM' || k === 'SMS_ANDROID');
    await record(n.school_id, m, u.id, { ...o, channel: o.channel === 'SMS' ? 'SMS' : o.channel });
    if (o.status === 'SENT') {
      await adminPool.query('UPDATE notifications SET relayed_by = $2, dispatched_at = now() WHERE id = $1', [n.id, config.nodeId]);
      relayed++;
    }
  }
  return { relayed };
}

// ─── Telegram : liaison des comptes parents (/start <code>) ───
export const newLinkCode = () => crypto.randomBytes(6).toString('base64url').replace(/[-_]/g, 'K').slice(0, 8).toUpperCase();
export async function pollTelegram() {
  const r = await adminPool.query<Row>("SELECT * FROM channel_configs WHERE channel = 'TELEGRAM' AND enabled");
  let linked = 0;
  for (const row of r.rows) {
    const c = toCfg(row);
    if (!c.config.botToken) continue;
    const offset = Number(row.settings?.updateOffset ?? 0);
    const u = await tg(c, 'getUpdates', { offset, timeout: 0, allowed_updates: ['message'] }).catch(() => null);
    if (!u?.ok || !Array.isArray(u.data.result)) continue;
    let next = offset;
    for (const upd of u.data.result as { update_id: number; message?: { chat: { id: number }; text?: string; from?: { first_name?: string } } }[]) {
      next = Math.max(next, upd.update_id + 1);
      const text = upd.message?.text ?? '';
      const chat = upd.message?.chat.id;
      if (!chat) continue;
      const code = text.match(/^\/start\s+([A-Z0-9]{6,12})/i)?.[1]?.toUpperCase();
      if (!code) { await tg(c, 'sendMessage', { chat_id: chat, text: 'Bonjour ! Pour recevoir les nouvelles de l’école, ouvrez le portail des familles, rubrique « Mon compte », puis « Connecter Telegram ».' }).catch(() => null); continue; }
      const botId = c.config.botToken.split(':')[0];
      const m = await adminPool.query(`UPDATE user_channels SET address = $2, verified_at = now(), link_code = NULL
        WHERE channel = 'TELEGRAM' AND link_code = $1 AND link_expires_at > now() RETURNING user_id`, [code, `${botId}:${chat}`]);
      const ok = !!m.rowCount;
      if (ok) linked++;
      await tg(c, 'sendMessage', { chat_id: chat, text: ok ? '✅ Votre compte est relié. Vous recevrez ici les absences, notes et annonces de l’établissement.' : 'Ce code est invalide ou expiré. Générez-en un nouveau depuis le portail des familles.' }).catch(() => null);
    }
    if (next !== offset) await adminPool.query("UPDATE channel_configs SET settings = settings || jsonb_build_object('updateOffset', $2::bigint) WHERE id = $1", [row.id, next]);
  }
  return { linked };
}
