import nodemailer from 'nodemailer';
import { config } from '../config.js';
import { db, schema } from '../db/index.js';

export type NotificationType = 'GRADE' | 'HOMEWORK' | 'RESOURCE' | 'ATTENDANCE' | 'ANNOUNCEMENT' | 'MESSAGE' | 'PAYMENT' | 'SYSTEM';

interface Notice {
  userId: string; studentId?: string | null; type: NotificationType; title: string; body: string;
  data?: Record<string, unknown>;
  /** Envoyer aussi par SMS (événements importants : absence, note, paiement, urgence). */
  sms?: boolean;
}

/**
 * Enregistre les notifications dans la transaction de la requête. L'envoi push/SMS/e-mail est assuré
 * par le dispatcher (lib/workers.ts) : fonctionne hors connexion sur une instance locale, les messages
 * partent dès que le serveur central les reçoit.
 */
export async function notify(notices: Notice[]) {
  if (!notices.length) return;
  await db.insert(schema.notifications).values(notices.map((n) => ({
    userId: n.userId, studentId: n.studentId ?? null, type: n.type, title: n.title, body: n.body, data: n.data ?? null, sms: !!n.sms,
  })));
}

// ─── Canaux d'envoi (adaptateurs remplaçables) ───
export async function sendSms(to: string, message: string, sender = config.sms.sender) {
  if (config.sms.provider === 'http' && config.sms.url) {
    const r = await fetch(config.sms.url, {
      method: 'POST', signal: AbortSignal.timeout(15_000),
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${config.sms.token}` },
      body: JSON.stringify({ to, message: message.slice(0, 459), sender }),
    });
    if (!r.ok) throw new Error(`SMS ${r.status}`);
    return;
  }
  if (!config.isTest) console.log(JSON.stringify({ level: 'info', msg: 'sms', to: to.replace(/\d{4}$/, '****'), length: message.length }));
}

let transporter: ReturnType<typeof nodemailer.createTransport> | null = null;
export async function sendEmail(to: string, subject: string, text: string, fromName?: string) {
  if (!config.smtp.host) {
    if (!config.isTest) console.log(JSON.stringify({ level: 'info', msg: 'email', subject }));
    return;
  }
  transporter ??= nodemailer.createTransport({
    host: config.smtp.host, port: config.smtp.port, secure: config.smtp.port === 465, requireTLS: config.smtp.port !== 465,
    auth: config.smtp.user ? { user: config.smtp.user, pass: config.smtp.pass } : undefined,
  });
  // Nom d'expéditeur de la marque, adresse technique inchangée (SPF/DKIM du domaine de la plateforme)
  const addr = config.smtp.from.match(/<([^>]+)>/)?.[1] ?? config.smtp.from;
  const from = fromName ? `"${fromName.replace(/["\r\n<>]/g, '')}" <${addr}>` : config.smtp.from;
  await transporter.sendMail({ from, to, subject, text });
}

export async function sendPush(messages: { to: string; title: string; body: string; data?: Record<string, unknown> }[]) {
  if (!config.expoPushEnabled || config.isTest || !messages.length) return;
  for (let i = 0; i < messages.length; i += 100) {
    await fetch('https://exp.host/--/api/v2/push/send', {
      method: 'POST', signal: AbortSignal.timeout(15_000),
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(messages.slice(i, i + 100).map((m) => ({ ...m, sound: 'default', channelId: 'default' }))),
    });
  }
}
