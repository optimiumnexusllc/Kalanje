import fs from 'node:fs';
import tty from 'node:tty';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { BlockedUrlError, guardedFetch } from '../netguard.js';

/*
 * Canaux d'envoi des messages aux familles. Chaque adaptateur est autonome et testable (« Tester l'envoi »).
 *  - SMS_HTTP    : passerelle SMS d'un fournisseur (Internet).
 *  - SMS_MODEM   : modem GSM / clé 3G branché sur le serveur local (commandes AT) — fonctionne SANS Internet.
 *  - SMS_ANDROID : téléphone Android passerelle sur le réseau local (application « SMS Gateway ») — SANS Internet.
 *  - WHATSAPP    : WhatsApp Business Cloud API (modèles de messages approuvés).
 *  - TELEGRAM    : bot Telegram (les parents relient leur compte en un clic).
 *  - SIGNAL      : passerelle signal-cli-rest-api auto-hébergée.
 */
export type ChannelKey = 'SMS_HTTP' | 'SMS_MODEM' | 'SMS_ANDROID' | 'WHATSAPP' | 'TELEGRAM' | 'SIGNAL';
export interface FieldDef { key: string; label: string; type?: 'text' | 'secret' | 'url' | 'number' | 'select' | 'textarea'; required?: boolean; help?: string; placeholder?: string; options?: { value: string; label: string }[] }
export interface ChannelCfg { config: Record<string, string>; settings: Record<string, unknown> }
export interface SendResult { ok: true; providerId?: string; parts?: number }
export interface Adapter {
  key: ChannelKey; name: string; family: 'SMS' | 'WHATSAPP' | 'TELEGRAM' | 'SIGNAL';
  description: string; offline: boolean; docsUrl?: string; fields: FieldDef[];
  /** Adresse du destinataire : numéro (E.164) ou identifiant de conversation. */
  send(c: ChannelCfg, to: string, msg: { title: string; body: string; text: string }): Promise<SendResult>;
  test(c: ChannelCfg): Promise<{ ok: boolean; message: string; info?: Record<string, unknown> }>;
}

export class ChannelError extends Error {}
/** Point d'injection pour les tests (remplace fetch). */
export const net = { fetch: (url: string, init?: RequestInit) => fetch(url, init) };
async function call(url: string, init: RequestInit & { json?: unknown; allowPrivate?: boolean } = {}) {
  const headers = new Headers(init.headers);
  let body = init.body;
  if (init.json !== undefined) { headers.set('Content-Type', 'application/json'); body = JSON.stringify(init.json); }
  let r: Response;
  const { allowPrivate, json: _json, ...rest } = init;
  try { r = await guardedFetch(url, { ...rest, headers, body, signal: AbortSignal.timeout(15_000) }, { allowPrivate }, net.fetch); } catch (e) {
    if (e instanceof BlockedUrlError) throw new ChannelError(`URL refusée : ${e.message}`);
    throw new ChannelError(`Injoignable : ${(e as Error).message}`);
  }
  if (r.status >= 300 && r.status < 400) throw new ChannelError(`Redirection refusée (HTTP ${r.status})`);
  const text = (await r.text()).slice(0, 1_000_000);
  let data: Record<string, unknown> = {};
  try { data = text ? JSON.parse(text) : {}; } catch { data = { raw: text.slice(0, 300) }; }
  return { ok: r.ok, status: r.status, data };
}
const need = (c: ChannelCfg, ...keys: string[]) => {
  const miss = keys.filter((k) => !c.config[k]);
  if (miss.length) throw new ChannelError(`Paramètres manquants : ${miss.join(', ')}`);
};
const digits = (phone: string) => phone.replace(/[^\d]/g, '');
const e164 = (phone: string) => `+${digits(phone)}`;
const fill = (tpl: string, v: Record<string, string>) => tpl.replace(/\{\{(\w+)\}\}/g, (_, k: string) => v[k] ?? '');

// ─── SMS : passerelle HTTP du fournisseur ─────────────────────────
const smsHttp: Adapter = {
  key: 'SMS_HTTP', name: 'Passerelle SMS (fournisseur)', family: 'SMS', offline: false,
  description: 'Fournisseur SMS en ligne (agrégateur local, Orange SMS API, Twilio, Infobip…). Les noms d’expéditeur sont déclarés via le registre des expéditeurs.',
  fields: [
    { key: 'url', label: 'URL d’envoi', type: 'url', required: true, placeholder: 'https://sms.fournisseur.ml/api/send' },
    { key: 'token', label: 'Jeton / clé API', type: 'secret' },
    { key: 'authHeader', label: 'En-tête d’authentification', placeholder: 'Authorization (valeur « Bearer <jeton> »)' },
    { key: 'bodyTemplate', label: 'Modèle du corps JSON', type: 'textarea', help: 'Variables : {{to}} {{message}} {{sender}}. Vide = {"to","message","sender"}.' },
    { key: 'sender', label: 'Expéditeur par défaut', placeholder: 'Kalanje' },
  ],
  async send(c, to, msg) {
    need(c, 'url');
    const vars = { to: e164(to), message: msg.text.slice(0, 459), sender: String(c.settings.sender ?? c.config.sender ?? 'Kalanje') };
    const esc = Object.fromEntries(Object.entries(vars).map(([k, v]) => [k, JSON.stringify(v).slice(1, -1)]));
    const body = c.config.bodyTemplate ? fill(c.config.bodyTemplate, esc) : JSON.stringify(vars);
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (c.config.token) headers[c.config.authHeader || 'Authorization'] = c.config.authHeader ? c.config.token : `Bearer ${c.config.token}`;
    const r = await call(c.config.url, { method: 'POST', headers, body, allowPrivate: true });
    if (!r.ok) throw new ChannelError(`Fournisseur SMS : HTTP ${r.status}`);
    return { ok: true, providerId: String(r.data.id ?? r.data.messageId ?? '') || undefined };
  },
  async test(c) {
    need(c, 'url');
    try { new URL(c.config.url); } catch { return { ok: false, message: 'URL invalide' }; }
    return { ok: true, message: 'Configuration valide. Utilisez « Envoyer un message test » pour vérifier la remise.' };
  },
};

// ─── SMS : modem GSM local (commandes AT) ─────────────────────────
/** Alphabet GSM 03.38 (7 bits) : au-delà, le message part en UCS-2 (70 caractères par SMS). */
const GSM = '@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !"#¤%&\'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà';
export const isGsm = (s: string) => [...s].every((ch) => GSM.includes(ch));
const ucs2hex = (s: string) => [...s].flatMap((ch) => { const cp = ch.codePointAt(0)!; return cp > 0xffff ? [ch.charCodeAt(0), ch.charCodeAt(1)] : [cp]; })
  .map((u) => u.toString(16).toUpperCase().padStart(4, '0')).join('');
/** Découpe en SMS simples numérotés (le mode texte des modems ne gère pas la concaténation). */
export function splitSms(text: string, ucs2: boolean) {
  const max = ucs2 ? 70 : 160;
  if (text.length <= max) return [text];
  const size = max - 6;
  const parts: string[] = [];
  for (let i = 0; i < text.length; i += size) parts.push(text.slice(i, i + size));
  return parts.map((p, i) => `(${i + 1}/${parts.length}) ${p}`);
}
const modemLocks = new Map<string, Promise<unknown>>();
/** Exécution exclusive par port série : un seul dialogue AT à la fois. */
function withPort<T>(device: string, fn: () => Promise<T>): Promise<T> {
  const prev = modemLocks.get(device) ?? Promise.resolve();
  const next = prev.catch(() => undefined).then(fn);
  modemLocks.set(device, next.catch(() => undefined));
  return next;
}
/**
 * Port série acceptable : noms de périphériques série connus uniquement (jamais « .. », ni un disque, ni un
 * fichier ordinaire), puis, à l'ouverture, cible réelle sous /dev et périphérique caractère. Un administrateur
 * d'établissement ne peut donc pas faire écrire des commandes AT dans un fichier du serveur.
 */
export const SERIAL_DEVICE = /^\/dev\/(kalanje-modem\d*|tty(USB|ACM|S|AMA|THS|mxc)\d{1,3}|serial\/by-(id|path)\/[\w:.+-]{1,200}|cu\.[\w.-]{1,100})$/;
/** Pseudo-terminal du simulateur de modem : uniquement pendant les tests automatisés. */
const TEST_PTY = /^\/dev\/pts\/\d{1,4}$/;
export const isSerialDevicePath = (device: string) =>
  !device.includes('..') && (SERIAL_DEVICE.test(device) || (process.env.NODE_ENV === 'test' && TEST_PTY.test(device)));

class AtSession {
  private buf = '';
  private rs: tty.ReadStream;
  private constructor(private fd: number) {
    this.rs = new tty.ReadStream(fd);
    this.rs.setRawMode(true);
    this.rs.setEncoding('latin1');
    this.rs.on('data', (d: string) => { this.buf += d; });
    this.rs.on('error', () => undefined);
  }
  static async open(device: string, baud: number) {
    if (!isSerialDevicePath(device)) throw new ChannelError('Port série invalide (ex. /dev/kalanje-modem, /dev/ttyUSB0)');
    if (!fs.existsSync(device)) throw new ChannelError(`Modem introuvable sur ${device} (branché ? transmis au conteneur ?)`);
    const real = fs.realpathSync(device);
    if (!real.startsWith('/dev/') || !fs.statSync(real).isCharacterDevice()) throw new ChannelError('Port série invalide : ce n’est pas un périphérique série');
    // Vitesse et mode brut (ignoré si le port ne le permet pas, ex. pseudo-terminal de test)
    await promisify(execFile)('stty', ['-F', device, String(baud), 'raw', '-echo', 'cs8', '-cstopb', '-parenb', 'clocal']).catch(() => undefined);
    const fd = fs.openSync(device, fs.constants.O_RDWR | fs.constants.O_NOCTTY | fs.constants.O_NONBLOCK);
    return new AtSession(fd);
  }
  private write(s: string) { fs.writeSync(this.fd, Buffer.from(s, 'latin1')); }
  async cmd(line: string, expect: RegExp = /\r\n(OK|ERROR|\+CM[SE] ERROR[^\r]*)\r\n/, timeout = 8000, raw = false) {
    this.buf = '';
    this.write(raw ? line : `${line}\r`);
    const t0 = Date.now();
    while (Date.now() - t0 < timeout) {
      const m = this.buf.match(expect);
      if (m) {
        if (/ERROR/.test(m[0]) && !/^>/.test(m[0])) throw new ChannelError(`Modem : ${line.split('\r')[0].slice(0, 20)} → ${m[0].trim()}`);
        return this.buf;
      }
      await new Promise((r) => setTimeout(r, 40));
    }
    throw new ChannelError(`Modem : pas de réponse à ${line.slice(0, 20)}`);
  }
  close() { this.rs.destroy(); }
}
export async function modemDialog<T>(c: ChannelCfg, fn: (s: AtSession) => Promise<T>) {
  need(c, 'device');
  const device = c.config.device;
  return withPort(device, async () => {
    const s = await AtSession.open(device, Number(c.config.baud || 115200));
    try {
      await s.cmd('AT');
      await s.cmd('ATE0');
      if (c.config.pin) {
        const st = await s.cmd('AT+CPIN?');
        if (/SIM PIN/.test(st)) await s.cmd(`AT+CPIN="${c.config.pin.replace(/\D/g, '')}"`, undefined, 15_000);
      }
      return await fn(s);
    } finally { s.close(); }
  });
}
const smsModem: Adapter = {
  key: 'SMS_MODEM', name: 'Modem GSM local', family: 'SMS', offline: true,
  description: 'Clé 3G/4G ou modem GSM (Huawei, ZTE, SIM800/SIM7600…) avec une puce Orange ou Moov, branché sur le serveur de l’établissement. Prévient les familles même pendant une coupure d’Internet.',
  fields: [
    { key: 'device', label: 'Port série', required: true, placeholder: '/dev/kalanje-modem', help: 'Dans le conteneur : /dev/kalanje-modem (variable KALANJE_MODEM_DEVICE de l’installation).' },
    { key: 'baud', label: 'Vitesse (bauds)', type: 'select', options: ['115200', '57600', '19200', '9600'].map((v) => ({ value: v, label: v })) },
    { key: 'pin', label: 'Code PIN de la puce', type: 'secret' },
    { key: 'smsc', label: 'Centre de messagerie (SMSC)', placeholder: 'Laisser vide : celui de la puce' },
  ],
  async send(c, to, msg) {
    const ucs2 = !isGsm(msg.text);
    const parts = splitSms(msg.text, ucs2);
    let last = '';
    await modemDialog(c, async (s) => {
      await s.cmd('AT+CMGF=1');
      if (c.config.smsc) await s.cmd(`AT+CSCA="${c.config.smsc.replace(/[^\d+]/g, '')}"`);
      await s.cmd(ucs2 ? 'AT+CSCS="UCS2"' : 'AT+CSCS="GSM"');
      await s.cmd(`AT+CSMP=17,167,0,${ucs2 ? 8 : 0}`);
      const num = e164(to);
      for (const p of parts) {
        await s.cmd(`AT+CMGS="${ucs2 ? ucs2hex(num) : num}"`, />\s?$/m, 8000);
        const out = await s.cmd(`${ucs2 ? ucs2hex(p) : p}\x1A`, /\+CMGS:\s*(\d+)[\s\S]*?\r\n(OK)\r\n|\r\n(ERROR|\+CMS ERROR[^\r]*)\r\n/, 60_000, true);
        last = out.match(/\+CMGS:\s*(\d+)/)?.[1] ?? '';
      }
    });
    return { ok: true, providerId: last || undefined, parts: parts.length };
  },
  async test(c) {
    const info: Record<string, unknown> = {};
    await modemDialog(c, async (s) => {
      info.model = (await s.cmd('AT+CGMM')).replace(/OK|\r|\n/g, ' ').trim();
      const csq = (await s.cmd('AT+CSQ')).match(/\+CSQ:\s*(\d+)/)?.[1];
      info.signal = csq ? Math.min(100, Math.round((Number(csq) / 31) * 100)) : null;
      info.operator = (await s.cmd('AT+COPS?')).match(/"([^"]+)"/)?.[1] ?? null;
      info.registered = /\+CREG:\s*\d,(1|5)/.test(await s.cmd('AT+CREG?'));
    });
    const ok = info.registered !== false;
    return { ok, info, message: ok ? `Modem prêt — ${info.model || 'modèle inconnu'}, réseau ${info.operator ?? '?'}, signal ${info.signal ?? '?'} %` : 'Modem détecté mais non enregistré sur le réseau (puce, PIN, couverture ?)' };
  },
};

// ─── SMS : téléphone Android passerelle (réseau local) ────────────
const smsAndroid: Adapter = {
  key: 'SMS_ANDROID', name: 'Téléphone Android passerelle', family: 'SMS', offline: true,
  description: 'Un smartphone Android de l’établissement avec l’application libre « SMS Gateway for Android » (mode serveur local) envoie les SMS via sa puce, sans Internet, sur le Wi-Fi de l’école.',
  docsUrl: 'https://sms-gate.app',
  fields: [
    { key: 'url', label: 'Adresse du téléphone', type: 'url', required: true, placeholder: 'http://192.168.1.50:8080' },
    { key: 'username', label: 'Utilisateur', required: true },
    { key: 'password', label: 'Mot de passe', type: 'secret', required: true },
  ],
  async send(c, to, msg) {
    need(c, 'url', 'username', 'password');
    const auth = `Basic ${Buffer.from(`${c.config.username}:${c.config.password}`).toString('base64')}`;
    const r = await call(`${c.config.url.replace(/\/$/, '')}/message`, { method: 'POST', allowPrivate: true, headers: { Authorization: auth }, json: { message: msg.text, phoneNumbers: [e164(to)] } });
    if (!r.ok) throw new ChannelError(`Téléphone passerelle : HTTP ${r.status}`);
    return { ok: true, providerId: String(r.data.id ?? '') || undefined };
  },
  async test(c) {
    need(c, 'url', 'username', 'password');
    const auth = `Basic ${Buffer.from(`${c.config.username}:${c.config.password}`).toString('base64')}`;
    const r = await call(`${c.config.url.replace(/\/$/, '')}/health`, { allowPrivate: true, headers: { Authorization: auth } });
    if (r.status === 401) return { ok: false, message: 'Identifiants refusés par le téléphone' };
    return r.ok ? { ok: true, message: 'Téléphone passerelle joignable sur le réseau local', info: r.data } : { ok: false, message: `Téléphone injoignable (HTTP ${r.status})` };
  },
};

// ─── WhatsApp Business Cloud API ─────────────────────────────────
const graph = (c: ChannelCfg) => `https://graph.facebook.com/${c.config.apiVersion || 'v21.0'}`;
const whatsapp: Adapter = {
  key: 'WHATSAPP', name: 'WhatsApp Business', family: 'WHATSAPP', offline: false,
  description: 'API WhatsApp Cloud de Meta. Hors d’une conversation ouverte par le parent, seuls des modèles de messages approuvés peuvent être envoyés (ex. « kalanje_notification » avec 2 variables : titre et texte).',
  docsUrl: 'https://developers.facebook.com/docs/whatsapp/cloud-api',
  fields: [
    { key: 'phoneNumberId', label: 'Identifiant du numéro (Phone number ID)', required: true },
    { key: 'accessToken', label: 'Jeton d’accès permanent', type: 'secret', required: true },
    { key: 'templateName', label: 'Modèle de message approuvé', placeholder: 'kalanje_notification', help: 'Vide : message texte libre (uniquement dans les 24 h suivant un message du parent).' },
    { key: 'templateLang', label: 'Langue du modèle', placeholder: 'fr' },
    { key: 'apiVersion', label: 'Version de l’API', placeholder: 'v21.0' },
  ],
  async send(c, to, msg) {
    need(c, 'phoneNumberId', 'accessToken');
    const json = c.config.templateName
      ? { messaging_product: 'whatsapp', to: digits(to), type: 'template', template: { name: c.config.templateName, language: { code: c.config.templateLang || 'fr' },
          components: [{ type: 'body', parameters: [{ type: 'text', text: msg.title.slice(0, 60) }, { type: 'text', text: msg.body.replace(/\s*\n\s*/g, ' ').slice(0, 900) }] }] } }
      : { messaging_product: 'whatsapp', to: digits(to), type: 'text', text: { body: `*${msg.title}*\n${msg.body}`.slice(0, 4000) } };
    const r = await call(`${graph(c)}/${encodeURIComponent(c.config.phoneNumberId)}/messages`, { method: 'POST', headers: { Authorization: `Bearer ${c.config.accessToken}` }, json });
    if (!r.ok) throw new ChannelError(`WhatsApp : ${String((r.data.error as { message?: string })?.message ?? `HTTP ${r.status}`)}`);
    return { ok: true, providerId: String((r.data.messages as { id: string }[] | undefined)?.[0]?.id ?? '') || undefined };
  },
  async test(c) {
    need(c, 'phoneNumberId', 'accessToken');
    const r = await call(`${graph(c)}/${encodeURIComponent(c.config.phoneNumberId)}?fields=display_phone_number,verified_name,quality_rating`, { headers: { Authorization: `Bearer ${c.config.accessToken}` } });
    if (!r.ok) return { ok: false, message: `WhatsApp : ${String((r.data.error as { message?: string })?.message ?? `HTTP ${r.status}`)}` };
    return { ok: true, info: r.data, message: `Numéro WhatsApp ${String(r.data.display_phone_number ?? '')} (${String(r.data.verified_name ?? '')}) connecté` };
  },
};

// ─── Telegram (bot) ───────────────────────────────────────────────
export const tg = (c: ChannelCfg, method: string, json?: unknown) => call(`https://api.telegram.org/bot${c.config.botToken}/${method}`, json ? { method: 'POST', json } : {});
const telegram: Adapter = {
  key: 'TELEGRAM', name: 'Telegram', family: 'TELEGRAM', offline: false,
  description: 'Bot Telegram gratuit et illimité. Créez le bot avec @BotFather ; chaque parent relie son compte depuis le portail (bouton « Connecter Telegram »).',
  docsUrl: 'https://core.telegram.org/bots#how-do-i-create-a-bot',
  fields: [{ key: 'botToken', label: 'Jeton du bot (BotFather)', type: 'secret', required: true, placeholder: '123456789:AA…' }],
  async send(c, to, msg) {
    need(c, 'botToken');
    const esc = (s: string) => s.replace(/[&<>]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[ch]!));
    const r = await tg(c, 'sendMessage', { chat_id: to, text: `<b>${esc(msg.title)}</b>\n${esc(msg.body)}`, parse_mode: 'HTML', disable_web_page_preview: true });
    if (!r.ok || r.data.ok === false) throw new ChannelError(`Telegram : ${String(r.data.description ?? `HTTP ${r.status}`)}`);
    return { ok: true, providerId: String((r.data.result as { message_id?: number })?.message_id ?? '') || undefined };
  },
  async test(c) {
    need(c, 'botToken');
    const r = await tg(c, 'getMe');
    if (!r.ok || r.data.ok === false) return { ok: false, message: `Telegram : ${String(r.data.description ?? `HTTP ${r.status}`)}` };
    const me = r.data.result as { username: string; first_name: string };
    return { ok: true, info: { botUsername: me.username }, message: `Bot @${me.username} (${me.first_name}) opérationnel` };
  },
};

// ─── Signal (signal-cli-rest-api) ─────────────────────────────────
const signal: Adapter = {
  key: 'SIGNAL', name: 'Signal', family: 'SIGNAL', offline: false,
  description: 'Messagerie chiffrée de bout en bout, via une passerelle signal-cli-rest-api hébergée par l’établissement ou la plateforme (numéro dédié enregistré).',
  docsUrl: 'https://github.com/bbernhard/signal-cli-rest-api',
  fields: [
    { key: 'url', label: 'Adresse de la passerelle', type: 'url', required: true, placeholder: 'http://signal-api:8080' },
    { key: 'number', label: 'Numéro Signal expéditeur', required: true, placeholder: '+22370000000' },
    { key: 'token', label: 'Jeton d’accès (proxy)', type: 'secret' },
  ],
  async send(c, to, msg) {
    need(c, 'url', 'number');
    const headers: Record<string, string> = c.config.token ? { Authorization: `Bearer ${c.config.token}` } : {};
    const r = await call(`${c.config.url.replace(/\/$/, '')}/v2/send`, { method: 'POST', allowPrivate: true, headers, json: { message: `${msg.title}\n${msg.body}`, number: c.config.number, recipients: [e164(to)] } });
    if (!r.ok) throw new ChannelError(`Signal : ${String(r.data.error ?? `HTTP ${r.status}`)}`);
    return { ok: true, providerId: String(r.data.timestamp ?? '') || undefined };
  },
  async test(c) {
    need(c, 'url', 'number');
    const headers: Record<string, string> = c.config.token ? { Authorization: `Bearer ${c.config.token}` } : {};
    const r = await call(`${c.config.url.replace(/\/$/, '')}/v1/about`, { allowPrivate: true, headers });
    return r.ok ? { ok: true, info: r.data, message: `Passerelle Signal joignable (${String((r.data.versions as string[] | undefined)?.join(', ') ?? 'API')})` } : { ok: false, message: `Passerelle Signal injoignable (HTTP ${r.status})` };
  },
};

export const ADAPTERS: Record<ChannelKey, Adapter> = { SMS_HTTP: smsHttp, SMS_MODEM: smsModem, SMS_ANDROID: smsAndroid, WHATSAPP: whatsapp, TELEGRAM: telegram, SIGNAL: signal };
export const channelCatalog = () => Object.values(ADAPTERS).map(({ key, name, family, description, offline, docsUrl, fields }) => ({ key, name, family, description, offline, docsUrl, fields }));
