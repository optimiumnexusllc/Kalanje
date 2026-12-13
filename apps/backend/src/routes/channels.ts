import { Router, type Request } from 'express';
import { z } from 'zod';
import { and, desc, eq, gte, isNull, sql } from 'drizzle-orm';
import { adminDb, db, schema } from '../db/index.js';
import { parse, zPhone } from '../lib/validate.js';
import { badRequest, notFound } from '../lib/errors.js';
import { ADMINS, me, requireRole } from '../middleware/auth.js';
import { audit } from '../lib/audit.js';
import { config } from '../config.js';
import { decrypt, encrypt } from '../lib/crypto.js';
import { ADAPTERS, ChannelError, channelCatalog, isSerialDevicePath, type ChannelKey } from '../lib/channels/adapters.js';
import { clearPolicyCache, DEFAULT_POLICY, effectivePolicy, LOGICAL, newLinkCode, NOTIF_TYPES, SMS_TRANSPORTS, sendSmsVia, toCfg } from '../lib/channels/dispatch.js';
import { smsBranding } from '../lib/branding.js';

const { channelConfigs, messageDeliveries, schools, userChannels, users } = schema;
const KEYS = Object.keys(ADAPTERS) as [ChannelKey, ...ChannelKey[]];

/** Périmètre : l'établissement actif, ou la plateforme (super-administrateur sans établissement sélectionné). */
function scope(req: Request): string | null {
  const u = me(req);
  if (u.role === 'SUPER_ADMIN') {
    const h = req.header('x-school-id');
    return h && /^[0-9a-f-]{36}$/i.test(h) ? h : null;
  }
  if (!u.schoolId) throw badRequest('Aucun établissement');
  return u.schoolId;
}
/** Les lignes de plateforme (school_id nul) ne sont accessibles qu'au super-administrateur (connexion propriétaire). */
const dbFor = (sid: string | null) => (sid ? db : adminDb);

function publicCfg(r: typeof channelConfigs.$inferSelect | undefined, key: ChannelKey) {
  const a = ADAPTERS[key];
  let cfg: Record<string, string> = {};
  if (r?.configEnc) try { cfg = JSON.parse(decrypt(r.configEnc)); } catch { cfg = {}; }
  const masked = Object.fromEntries(a.fields.map((f) => [f.key, cfg[f.key] ? (f.type === 'secret' ? `••••${cfg[f.key].slice(-4)}` : cfg[f.key]) : '']));
  return {
    channel: key, configured: !!r && a.fields.filter((f) => f.required).every((f) => !!cfg[f.key]), enabled: r?.enabled ?? false,
    id: r?.id ?? null, nodeId: r?.nodeId ?? null, config: masked, settings: r?.settings ?? {},
    lastTestAt: r?.lastTestAt ?? null, lastTestOk: r?.lastTestOk ?? null, lastTestMessage: r?.lastTestMessage ?? null,
  };
}

export const channelsRouter = Router();
channelsRouter.use(requireRole(...ADMINS));

channelsRouter.get('/catalog', (_req, res) => {
  res.json({ channels: channelCatalog(), types: NOTIF_TYPES, logical: LOGICAL, smsTransports: SMS_TRANSPORTS, nodeRole: config.nodeRole, nodeId: config.nodeId });
});

channelsRouter.get('/', async (req, res) => {
  const sid = scope(req);
  const own = await dbFor(sid).select().from(channelConfigs).where(sid ? eq(channelConfigs.schoolId, sid) : isNull(channelConfigs.schoolId));
  // Héritage : canaux de la plateforme disponibles pour l'établissement (sans révéler leurs paramètres)
  const platform = sid ? await adminDb.select({ channel: channelConfigs.channel, enabled: channelConfigs.enabled }).from(channelConfigs).where(isNull(channelConfigs.schoolId)) : [];
  res.json(KEYS.map((k) => ({
    ...publicCfg(own.find((r) => r.channel === k), k),
    inherited: platform.some((p) => p.channel === k && p.enabled),
  })));
});

// ─── Politique d'acheminement ───
const zLogical = z.enum(LOGICAL);
const zPolicy = z.object({
  routes: z.partialRecord(z.enum(NOTIF_TYPES), z.array(zLogical).max(6)),
  strategy: z.partialRecord(z.enum(NOTIF_TYPES), z.enum(['ALL', 'FIRST'])),
  smsOnlyImportant: z.boolean(),
  smsTransports: z.array(z.enum(SMS_TRANSPORTS)).min(1).max(3),
  quietHours: z.object({ from: z.string().regex(/^\d{2}:\d{2}$/), to: z.string().regex(/^\d{2}:\d{2}$/) }).nullable(),
  urgentTypes: z.array(z.enum(NOTIF_TYPES)),
  dailySmsCap: z.number().int().min(0).max(50),
  offlineRelay: z.boolean(),
  relayAfterMinutes: z.number().int().min(1).max(120),
}).partial();

channelsRouter.get('/policy', async (req, res) => {
  const sid = scope(req);
  if (!sid) return res.json({ policy: DEFAULT_POLICY, defaults: DEFAULT_POLICY });
  const [s] = await db.select({ settings: schools.settings }).from(schools).where(eq(schools.id, sid));
  res.json({ policy: effectivePolicy(s?.settings), defaults: DEFAULT_POLICY });
});

channelsRouter.put('/policy', async (req, res) => {
  const sid = scope(req);
  if (!sid) throw badRequest('Sélectionnez un établissement');
  const p = parse(zPolicy, req.body);
  const [s] = await db.select().from(schools).where(eq(schools.id, sid));
  const messaging = { ...(s.settings.messaging ?? {}), ...p };
  await db.update(schools).set({ settings: { ...s.settings, messaging } }).where(eq(schools.id, sid));
  clearPolicyCache();
  await audit(req, { action: 'UPDATE', entity: 'messaging_policy', entityId: sid, schoolId: sid, before: s.settings.messaging ?? null, after: messaging });
  res.json({ policy: effectivePolicy({ ...s.settings, messaging }) });
});

channelsRouter.put('/:channel', async (req, res) => {
  const sid = scope(req);
  const key = parse(z.enum(KEYS), req.params.channel);
  const b = parse(z.object({
    enabled: z.boolean().default(true), config: z.record(z.string().max(40), z.string().max(4000)).default({}),
    nodeId: z.string().max(60).nullable().optional(), settings: z.record(z.string().max(40), z.unknown()).optional(),
  }), req.body);
  const a = ADAPTERS[key];
  const x = dbFor(sid);
  const [cur] = await x.select().from(channelConfigs).where(and(eq(channelConfigs.channel, key), sid ? eq(channelConfigs.schoolId, sid) : isNull(channelConfigs.schoolId)));
  let cfg: Record<string, string> = {};
  if (cur?.configEnc) try { cfg = JSON.parse(decrypt(cur.configEnc)); } catch { cfg = {}; }
  for (const f of a.fields) {
    const v = b.config[f.key];
    if (v === undefined || v.startsWith('••••')) continue;
    if (v === '') delete cfg[f.key]; else cfg[f.key] = v.trim();
    if (f.type === 'url' && cfg[f.key]) { try { new URL(cfg[f.key]); } catch { throw badRequest(`${f.label} : URL invalide`); } }
  }
  if (key === 'SMS_MODEM' && cfg.device && !isSerialDevicePath(cfg.device)) throw badRequest('Port série invalide (ex. /dev/kalanje-modem, /dev/ttyUSB0)');
  const values = { enabled: b.enabled, configEnc: Object.keys(cfg).length ? encrypt(JSON.stringify(cfg)) : null, nodeId: b.nodeId ?? cur?.nodeId ?? null,
    settings: { ...(cur?.settings ?? {}), ...(b.settings ?? {}) }, updatedBy: me(req).id, updatedAt: new Date(), lastTestOk: null, lastTestMessage: null, lastTestAt: null };
  const [row] = cur
    ? await x.update(channelConfigs).set(values).where(eq(channelConfigs.id, cur.id)).returning()
    : await x.insert(channelConfigs).values({ ...values, schoolId: sid, channel: key }).returning();
  await audit(req, { action: cur ? 'UPDATE' : 'CREATE', entity: 'channel_config', entityId: row.id, schoolId: sid, after: { channel: key, enabled: row.enabled, fields: Object.keys(cfg) } });
  res.json(publicCfg(row, key));
});

channelsRouter.delete('/:channel', async (req, res) => {
  const sid = scope(req);
  const key = parse(z.enum(KEYS), req.params.channel);
  await dbFor(sid).delete(channelConfigs).where(and(eq(channelConfigs.channel, key), sid ? eq(channelConfigs.schoolId, sid) : isNull(channelConfigs.schoolId)));
  await audit(req, { action: 'DELETE', entity: 'channel_config', schoolId: sid, after: { channel: key } });
  res.json({ ok: true });
});

/** Test de connexion, puis envoi réel d'un message de test au numéro (ou à la conversation) indiqué. */
channelsRouter.post('/:channel/test', async (req, res) => {
  const sid = scope(req);
  const key = parse(z.enum(KEYS), req.params.channel);
  const { to } = parse(z.object({ to: z.string().max(40).optional() }), req.body);
  const x = dbFor(sid);
  const [row] = await x.select().from(channelConfigs).where(and(eq(channelConfigs.channel, key), sid ? eq(channelConfigs.schoolId, sid) : isNull(channelConfigs.schoolId)));
  if (!row) throw notFound('Canal non configuré');
  const c = toCfg({ id: row.id, school_id: row.schoolId, channel: key, enabled: row.enabled, node_id: row.nodeId, config_enc: row.configEnc, settings: row.settings });
  const a = ADAPTERS[key];
  let result: { ok: boolean; message: string; info?: Record<string, unknown> };
  try {
    result = await a.test(c);
    if (result.ok && to) {
      const brand = await smsBranding(sid).catch(() => smsBranding(null));
      const s = await a.send({ ...c, settings: { ...c.settings, sender: brand.sender } }, to, { title: 'Message de test', body: 'La messagerie Kalanjɛ de votre établissement fonctionne.', text: `Kalanjɛ : message de test du canal ${a.name}. La messagerie de votre établissement fonctionne.` });
      result = { ...result, message: `${result.message} — message de test envoyé${s.parts && s.parts > 1 ? ` (${s.parts} SMS)` : ''}` };
    }
  } catch (e) {
    result = { ok: false, message: e instanceof ChannelError ? e.message : `Échec : ${(e as Error).message}` };
  }
  // Le nom du bot Telegram est mémorisé pour les liens de liaison des parents
  const extra = key === 'TELEGRAM' && result.info?.botUsername ? { settings: { ...row.settings, botUsername: result.info.botUsername } } : {};
  await x.update(channelConfigs).set({ lastTestAt: new Date(), lastTestOk: result.ok, lastTestMessage: result.message.slice(0, 300), ...extra }).where(eq(channelConfigs.id, row.id));
  await audit(req, { action: 'TEST', entity: 'channel_config', entityId: row.id, schoolId: sid, after: { channel: key, ok: result.ok, to: to ? to.replace(/\d{4}$/, '****') : null } });
  res.json(result);
});

channelsRouter.get('/deliveries', async (req, res) => {
  const sid = scope(req);
  const q = parse(z.object({ channel: z.string().max(20).optional(), status: z.enum(['SENT', 'FAILED', 'SKIPPED']).optional() }), req.query);
  const x = dbFor(sid);
  const rows = await x.select({ d: messageDeliveries, name: sql<string>`${users.firstName} || ' ' || ${users.lastName}`, phone: users.phone })
    .from(messageDeliveries).leftJoin(users, eq(users.id, messageDeliveries.userId))
    .where(and(sid ? eq(messageDeliveries.schoolId, sid) : undefined, q.channel ? eq(messageDeliveries.channel, q.channel) : undefined, q.status ? eq(messageDeliveries.status, q.status) : undefined))
    .orderBy(desc(messageDeliveries.createdAt)).limit(300);
  res.json(rows.map((r) => ({ ...r.d, recipient: r.name, phone: r.phone ? r.phone.replace(/\d{4}$/, '••••') : null })));
});

channelsRouter.get('/stats', async (req, res) => {
  const sid = scope(req);
  const x = dbFor(sid);
  const rows = await x.select({ channel: messageDeliveries.channel, status: messageDeliveries.status, n: sql<number>`count(*)::int` }).from(messageDeliveries)
    .where(and(sid ? eq(messageDeliveries.schoolId, sid) : undefined, gte(messageDeliveries.createdAt, new Date(Date.now() - 7 * 86400_000))))
    .groupBy(messageDeliveries.channel, messageDeliveries.status);
  const linked = sid ? await db.execute(sql`SELECT c.channel, count(*)::int AS n FROM user_channels c JOIN users u ON u.id = c.user_id
      WHERE c.verified_at IS NOT NULL AND (u.school_id = ${sid} OR u.id IN (SELECT g.parent_id FROM guardianships g JOIN students s ON s.id = g.student_id WHERE s.school_id = ${sid}))
      GROUP BY c.channel`) : { rows: [] };
  res.json({ deliveries: rows, linked: linked.rows });
});

/** Message de diffusion par SMS (annonce urgente), envoyé par la meilleure voie disponible. */
channelsRouter.post('/sms-test-route', async (req, res) => {
  const sid = scope(req);
  const { to } = parse(z.object({ to: zPhone }), req.body);
  const s = sid ? (await db.select({ settings: schools.settings }).from(schools).where(eq(schools.id, sid)))[0]?.settings : undefined;
  const p = effectivePolicy(s);
  const brand = await smsBranding(sid).catch(() => smsBranding(null));
  const o = await sendSmsVia(sid, p.smsTransports, to, `Kalanjɛ : test de l’acheminement SMS (${p.smsTransports.join(' → ')}).`, brand.sender);
  res.json(o);
});

// ═══ Côté familles : liaison WhatsApp, Telegram, Signal ═══
export const parentChannelsRouter = Router();
parentChannelsRouter.use(requireRole('PARENT', 'TEACHER', 'SCHOOL_ADMIN'));

/** Canaux proposés au parent (configurés pour l'un de ses établissements ou par la plateforme) et ses liaisons. */
parentChannelsRouter.get('/', async (req, res) => {
  const u = me(req);
  const sch = await adminDb.execute(sql`SELECT DISTINCT s.school_id AS id FROM guardianships g JOIN students s ON s.id = g.student_id WHERE g.parent_id = ${u.id} AND g.is_active
    UNION SELECT school_id FROM users WHERE id = ${u.id} AND school_id IS NOT NULL`);
  const ids = sch.rows.map((r) => String(r.id));
  const cfg = await adminDb.select().from(channelConfigs).where(and(eq(channelConfigs.enabled, true), sql`(${channelConfigs.schoolId} IS NULL OR ${channelConfigs.schoolId} = ANY(${`{${ids.join(',')}}`}::uuid[]))`));
  const links = await db.select().from(userChannels).where(eq(userChannels.userId, u.id));
  const out = (['WHATSAPP', 'TELEGRAM', 'SIGNAL'] as const).map((k) => {
    const c = cfg.find((x) => x.channel === k);
    const l = links.find((x) => x.channel === k);
    return { channel: k, available: !!c, linked: !!l?.verifiedAt, address: l?.verifiedAt ? (k === 'TELEGRAM' ? 'Telegram' : l.address) : null,
      botUsername: k === 'TELEGRAM' ? (cfg.find((x) => x.channel === 'TELEGRAM' && x.settings?.botUsername)?.settings.botUsername as string | undefined) ?? null : null };
  });
  res.json(out);
});

parentChannelsRouter.post('/:channel/link', async (req, res) => {
  const u = me(req);
  const key = parse(z.enum(['WHATSAPP', 'TELEGRAM', 'SIGNAL']), req.params.channel);
  const [usr] = await db.select().from(users).where(eq(users.id, u.id));
  const [cur] = await db.select().from(userChannels).where(and(eq(userChannels.userId, u.id), eq(userChannels.channel, key)));
  if (key === 'TELEGRAM') {
    // Code à usage unique (30 min) transmis au bot via le lien t.me/<bot>?start=<code>
    const code = newLinkCode();
    const values = { linkCode: code, linkExpiresAt: new Date(Date.now() + 30 * 60_000) };
    if (cur) await db.update(userChannels).set(values).where(eq(userChannels.id, cur.id));
    else await db.insert(userChannels).values({ userId: u.id, channel: key, ...values });
    const [c] = await adminDb.select().from(channelConfigs).where(and(eq(channelConfigs.channel, 'TELEGRAM'), eq(channelConfigs.enabled, true), sql`${channelConfigs.settings} ? 'botUsername'`)).limit(1);
    const bot = c?.settings.botUsername as string | undefined;
    await audit(req, { action: 'CHANNEL_LINK_START', entity: 'user', entityId: u.id, after: { channel: key } });
    return res.json({ code, link: bot ? `https://t.me/${bot}?start=${code}` : null, botUsername: bot ?? null, expiresInMin: 30 });
  }
  // WhatsApp / Signal : consentement explicite pour un numéro (par défaut celui du compte)
  const { phone } = parse(z.object({ phone: zPhone.optional() }), req.body);
  const address = (phone ?? usr.phone ?? '').replace(/[^\d+]/g, '');
  if (!address) throw badRequest('Numéro de téléphone requis');
  const values = { address, verifiedAt: new Date(), linkCode: null, linkExpiresAt: null };
  if (cur) await db.update(userChannels).set(values).where(eq(userChannels.id, cur.id));
  else await db.insert(userChannels).values({ userId: u.id, channel: key, ...values });
  await db.update(users).set({ notifyPrefs: { ...usr.notifyPrefs, [key.toLowerCase()]: true } }).where(eq(users.id, u.id));
  await audit(req, { action: 'CHANNEL_OPT_IN', entity: 'user', entityId: u.id, after: { channel: key, address: address.replace(/\d{4}$/, '****') } });
  res.json({ ok: true });
});

parentChannelsRouter.delete('/:channel', async (req, res) => {
  const u = me(req);
  const key = parse(z.enum(['WHATSAPP', 'TELEGRAM', 'SIGNAL']), req.params.channel);
  await db.delete(userChannels).where(and(eq(userChannels.userId, u.id), eq(userChannels.channel, key)));
  await audit(req, { action: 'CHANNEL_OPT_OUT', entity: 'user', entityId: u.id, after: { channel: key } });
  res.json({ ok: true });
});

