import { Router, type Request } from 'express';
import { rateLimit } from 'express-rate-limit';
import QRCode from 'qrcode';
import { z } from 'zod';
import { and, count, desc, eq, gt, isNull, lt, or, sql } from 'drizzle-orm';
import { adminDb, schema, type DB } from '../db/index.js';
import { config } from '../config.js';
import { parse } from '../lib/validate.js';
import { zStrongPassword } from '../lib/passwords.js';
import { badRequest, forbidden, HttpError, unauthorized } from '../lib/errors.js';
import {
  DUMMY_HASH, hashPassword, otpCode, randomToken, sha256, signAccessToken, signMfaToken, verifyMfaToken, verifyPassword,
} from '../lib/tokens.js';
import { authenticate, me } from '../middleware/auth.js';
import { sendEmail, sendSms } from '../lib/notify.js';
import { audit } from '../lib/audit.js';
import { decrypt, encrypt, safeEqual } from '../lib/crypto.js';
import { generateSecret, otpauthUrl, totpStep, verifyTotp } from '../lib/totp.js';

/*
 * Les routes d'authentification s'exécutent avant tout contexte utilisateur : elles utilisent la connexion
 * propriétaire, uniquement sur les tables de comptes et de sessions.
 */
const { users, refreshTokens, passwordResets, schools } = schema;
export const authRouter = Router();

const normalizeIdentifier = (s: string) => (s.includes('@') ? s.trim().toLowerCase() : s.replace(/[\s.-]/g, ''));

const limiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: config.isTest ? 10_000 : 30, standardHeaders: true, legacyHeaders: false,
  message: { error: 'Trop de tentatives, réessayez dans quelques minutes' } });
/** Limite par compte visé, en plus de la limite par adresse IP (attaques distribuées). */
const perAccount = rateLimit({ windowMs: 15 * 60 * 1000, limit: config.isTest ? 10_000 : 10, standardHeaders: true, legacyHeaders: false,
  keyGenerator: (req) => `acct:${normalizeIdentifier(String((req.body as { identifier?: string })?.identifier ?? '').slice(0, 120)).toLowerCase()}`,
  message: { error: 'Trop de tentatives sur ce compte, réessayez dans 15 minutes' } });

const findByIdentifier = async (identifier: string) => {
  const id = normalizeIdentifier(identifier);
  // Identifiant : e-mail, téléphone, ou nom d'utilisateur des comptes élèves (souvent le matricule)
  const uname = identifier.trim().toLowerCase();
  const [u] = await adminDb.select().from(users).where(or(eq(users.email, id), eq(users.phone, id), sql`lower(${users.username}) = ${uname}`));
  return u;
};

type User = typeof users.$inferSelect;
export function publicUser(u: User, school?: { id: string; name: string; slug: string; type: string } | null) {
  return {
    id: u.id, role: u.role, firstName: u.firstName, lastName: u.lastName, phone: u.phone, email: u.email, username: u.username, studentId: u.studentId,
    schoolId: u.schoolId, school: school ?? null, mustChangePassword: u.mustChangePassword, notifyPrefs: u.notifyPrefs, locale: u.locale,
    mfaEnabled: u.mfaEnabled, mfaSetupRequired: config.mfaRequiredRoles.includes(u.role) && !u.mfaEnabled,
  };
}

async function schoolOf(u: User) {
  if (!u.schoolId) return null;
  const [s] = await adminDb.select({ id: schools.id, name: schools.name, slug: schools.slug, type: schools.type }).from(schools).where(eq(schools.id, u.schoolId));
  return s ?? null;
}

async function issueTokens(u: User) {
  const refreshToken = randomToken();
  await adminDb.insert(refreshTokens).values({ userId: u.id, tokenHash: sha256(refreshToken), expiresAt: new Date(Date.now() + config.refreshTokenDays * 86400_000) });
  return { accessToken: signAccessToken({ id: u.id, role: u.role, schoolId: u.schoolId, tv: u.tokenVersion }), refreshToken };
}

/** Révoque toutes les sessions d'un compte (jetons d'accès compris, via la version). */
export async function revokeAllSessions(userId: string, exec: DB = adminDb) {
  await exec.update(users).set({ tokenVersion: sql`${users.tokenVersion} + 1` }).where(eq(users.id, userId));
  await exec.update(refreshTokens).set({ revokedAt: new Date() }).where(and(eq(refreshTokens.userId, userId), isNull(refreshTokens.revokedAt)));
}

async function registerFailure(u: User, req: Request, reason: string) {
  const failed = u.failedLogins + 1;
  await adminDb.update(users).set({ failedLogins: failed, lockedUntil: failed >= 5 ? new Date(Date.now() + 15 * 60_000) : null }).where(eq(users.id, u.id));
  await audit(req, { action: 'LOGIN_FAILED', entity: 'user', entityId: u.id, schoolId: u.schoolId, after: { reason, failed } });
}

async function completeLogin(u: User, req: Request) {
  await adminDb.update(users).set({ failedLogins: 0, lockedUntil: null, lastLoginAt: new Date() }).where(eq(users.id, u.id));
  await audit(req, { action: 'LOGIN', entity: 'user', entityId: u.id, schoolId: u.schoolId, after: { ip: req.ip, ua: String(req.headers['user-agent'] ?? '').slice(0, 120) } });
  const [fresh] = await adminDb.select().from(users).where(eq(users.id, u.id));
  return { ...(await issueTokens(fresh)), user: publicUser(fresh, await schoolOf(fresh)) };
}

const LOGIN_FAILED = 'Identifiant ou mot de passe incorrect. Après 5 échecs, le compte est bloqué 15 minutes.';

authRouter.post('/login', limiter, perAccount, async (req, res) => {
  const body = parse(z.object({ identifier: z.string().min(3).max(120), password: z.string().min(1).max(128) }), req.body);
  const u = await findByIdentifier(body.identifier);
  if (!u) { await verifyPassword(body.password, DUMMY_HASH); throw unauthorized(LOGIN_FAILED); }
  // Compte bloqué : même réponse qu'un mot de passe faux, et même coût (l'existence du compte ne se devine pas).
  if (u.lockedUntil && u.lockedUntil > new Date()) { await verifyPassword(body.password, DUMMY_HASH); throw unauthorized(LOGIN_FAILED); }
  if (!(await verifyPassword(body.password, u.passwordHash))) { await registerFailure(u, req, 'password'); throw unauthorized(LOGIN_FAILED); }
  if (!u.isActive) throw forbidden('Compte désactivé. Contactez l’établissement.');
  if (u.mfaEnabled) return res.json({ mfaRequired: true, mfaToken: signMfaToken(u.id) });
  res.json(await completeLogin(u, req));
});

/** Deuxième étape : code à 6 chiffres de l'application d'authentification. */
authRouter.post('/mfa/verify', limiter, async (req, res) => {
  const body = parse(z.object({ mfaToken: z.string().min(20), code: z.string().regex(/^\d{6}$/) }), req.body);
  let userId: string;
  try { userId = verifyMfaToken(body.mfaToken); } catch { throw unauthorized('Étape expirée, reconnectez-vous'); }
  const [u] = await adminDb.select().from(users).where(eq(users.id, userId));
  if (!u?.isActive || !u.mfaEnabled || !u.mfaSecret) throw unauthorized();
  if (u.lockedUntil && u.lockedUntil > new Date()) throw forbidden('Compte temporairement bloqué. Réessayez dans 15 minutes.');
  const step = totpStep(decrypt(u.mfaSecret), body.code);
  if (step === null) { await registerFailure(u, req, 'mfa'); throw unauthorized('Code incorrect'); }
  // Un code déjà accepté (ou plus ancien) est refusé : mise à jour conditionnelle, sûre en cas de requêtes simultanées.
  const [claimed] = await adminDb.update(users).set({ mfaLastStep: step })
    .where(and(eq(users.id, u.id), or(isNull(users.mfaLastStep), lt(users.mfaLastStep, step)))).returning({ id: users.id });
  if (!claimed) { await registerFailure(u, req, 'mfa-replay'); throw unauthorized('Code déjà utilisé : attendez le code suivant'); }
  res.json(await completeLogin(u, req));
});

authRouter.post('/refresh', limiter, async (req, res) => {
  const { refreshToken } = parse(z.object({ refreshToken: z.string().min(10).max(200) }), req.body);
  const [row] = await adminDb.select().from(refreshTokens).where(eq(refreshTokens.tokenHash, sha256(refreshToken)));
  if (!row || row.expiresAt < new Date()) throw unauthorized('Session expirée');
  if (row.revokedAt) {
    // Réutilisation d'un jeton déjà consommé : vol probable → toutes les sessions du compte sont coupées.
    await revokeAllSessions(row.userId);
    await audit(req, { action: 'SECURITY_TOKEN_REUSE', entity: 'user', entityId: row.userId, after: { ip: req.ip } });
    throw unauthorized('Session révoquée pour raison de sécurité, reconnectez-vous');
  }
  const [u] = await adminDb.select().from(users).where(eq(users.id, row.userId));
  if (!u?.isActive) throw unauthorized('Compte désactivé');
  // Consommation atomique : deux requêtes simultanées avec le même jeton n'obtiennent pas chacune une session.
  const [consumed] = await adminDb.update(refreshTokens).set({ revokedAt: new Date() })
    .where(and(eq(refreshTokens.id, row.id), isNull(refreshTokens.revokedAt))).returning({ id: refreshTokens.id });
  if (!consumed) throw unauthorized('Session expirée');
  res.json(await issueTokens(u));
});

authRouter.post('/logout', async (req, res) => {
  const token = (req.body as { refreshToken?: string })?.refreshToken;
  if (typeof token === 'string') await adminDb.update(refreshTokens).set({ revokedAt: new Date() }).where(eq(refreshTokens.tokenHash, sha256(token)));
  res.json({ ok: true });
});

async function currentUser(req: Request) {
  const [u] = await adminDb.select().from(users).where(eq(users.id, me(req).id));
  if (!u || !u.isActive || u.tokenVersion !== me(req).tv) throw unauthorized();
  return u;
}

authRouter.get('/me', authenticate, async (req, res) => {
  const u = await currentUser(req);
  res.json(publicUser(u, await schoolOf(u)));
});

authRouter.post('/change-password', authenticate, limiter, async (req, res) => {
  const body = parse(z.object({ currentPassword: z.string().max(128), newPassword: zStrongPassword }), req.body);
  const u = await currentUser(req);
  if (!(await verifyPassword(body.currentPassword, u.passwordHash))) throw badRequest('Mot de passe actuel incorrect');
  if (await verifyPassword(body.newPassword, u.passwordHash)) throw badRequest('Le nouveau mot de passe doit être différent');
  await adminDb.update(users).set({ passwordHash: await hashPassword(body.newPassword), mustChangePassword: false }).where(eq(users.id, u.id));
  await revokeAllSessions(u.id);
  await audit(req, { action: 'PASSWORD_CHANGE', entity: 'user', entityId: u.id, schoolId: u.schoolId });
  const [fresh] = await adminDb.select().from(users).where(eq(users.id, u.id));
  res.json({ ...(await issueTokens(fresh)), ok: true });
});

authRouter.post('/forgot-password', limiter, perAccount, async (req, res) => {
  const { identifier } = parse(z.object({ identifier: z.string().min(3).max(120) }), req.body);
  const u = await findByIdentifier(identifier);
  const [recent] = u ? await adminDb.select({ n: count() }).from(passwordResets)
    .where(and(eq(passwordResets.userId, u.id), gt(passwordResets.createdAt, new Date(Date.now() - 3600_000)))) : [{ n: 0 }];
  if (u?.isActive && recent.n < 3) {
    const code = otpCode();
    await adminDb.update(passwordResets).set({ usedAt: new Date() }).where(and(eq(passwordResets.userId, u.id), isNull(passwordResets.usedAt)));
    await adminDb.insert(passwordResets).values({ userId: u.id, codeHash: sha256(code), expiresAt: new Date(Date.now() + 15 * 60_000) });
    const msg = `Kalanje : votre code de réinitialisation est ${code} (valable 15 min). Ne le communiquez à personne.`;
    try {
      if (identifier.includes('@') && u.email) await sendEmail(u.email, 'Réinitialisation du mot de passe', msg);
      else if (u.phone) await sendSms(u.phone, msg);
    } catch { /* indisponibilité du canal : la réponse reste identique */ }
    if (config.isTest) res.setHeader('X-Test-Code', code);
  }
  // Réponse identique que le compte existe ou non (pas d'énumération)
  res.json({ ok: true, message: 'Si le compte existe, un code a été envoyé.' });
});

authRouter.post('/reset-password', limiter, perAccount, async (req, res) => {
  const body = parse(z.object({ identifier: z.string().max(120), code: z.string().regex(/^\d{6}$/), newPassword: zStrongPassword }), req.body);
  const u = await findByIdentifier(body.identifier);
  if (!u) throw badRequest('Code invalide ou expiré');
  const [r] = await adminDb.select().from(passwordResets).where(and(eq(passwordResets.userId, u.id), isNull(passwordResets.usedAt),
    gt(passwordResets.expiresAt, new Date()))).orderBy(desc(passwordResets.createdAt)).limit(1);
  if (!r || r.attempts >= 5) throw badRequest('Code invalide ou expiré');
  if (!safeEqual(r.codeHash, sha256(body.code))) {
    await adminDb.update(passwordResets).set({ attempts: r.attempts + 1 }).where(eq(passwordResets.id, r.id));
    throw badRequest('Code invalide ou expiré');
  }
  await adminDb.update(passwordResets).set({ usedAt: new Date() }).where(eq(passwordResets.id, r.id));
  await adminDb.update(users).set({ passwordHash: await hashPassword(body.newPassword), mustChangePassword: false, failedLogins: 0, lockedUntil: null }).where(eq(users.id, u.id));
  await revokeAllSessions(u.id);
  await audit(req, { action: 'PASSWORD_RESET', entity: 'user', entityId: u.id, schoolId: u.schoolId });
  res.json({ ok: true });
});

authRouter.patch('/me/preferences', authenticate, async (req, res) => {
  const body = parse(z.object({
    notifyPrefs: z.object({ push: z.boolean(), sms: z.boolean(), email: z.boolean(), whatsapp: z.boolean().optional(), telegram: z.boolean().optional(), signal: z.boolean().optional() }).optional(),
    pushToken: z.string().regex(/^(ExponentPushToken|ExpoPushToken)\[[\w-]+\]$/).max(300).nullable().optional(),
    locale: z.enum(['fr', 'ar', 'bm', 'en']).optional(),
  }), req.body);
  const u = await currentUser(req);
  const [n] = await adminDb.update(users).set(body).where(eq(users.id, u.id)).returning();
  res.json(publicUser(n, await schoolOf(n)));
});

// ─── Double authentification (TOTP) ───
authRouter.post('/mfa/setup', authenticate, limiter, async (req, res) => {
  const u = await currentUser(req);
  if (u.mfaEnabled) throw badRequest('La double authentification est déjà active');
  const secret = generateSecret();
  await adminDb.update(users).set({ mfaSecret: encrypt(secret) }).where(eq(users.id, u.id));
  const url = otpauthUrl(secret, u.email ?? u.phone ?? u.id);
  res.json({ secret, otpauthUrl: url, qrDataUrl: await QRCode.toDataURL(url, { margin: 1, width: 220 }) });
});

authRouter.post('/mfa/enable', authenticate, limiter, async (req, res) => {
  const { code } = parse(z.object({ code: z.string().regex(/^\d{6}$/) }), req.body);
  const u = await currentUser(req);
  if (!u.mfaSecret) throw badRequest('Lancez d’abord la configuration');
  const step = totpStep(decrypt(u.mfaSecret), code);
  if (step === null) throw badRequest('Code incorrect : vérifiez l’heure du téléphone et réessayez');
  await adminDb.update(users).set({ mfaEnabled: true, mfaLastStep: step }).where(eq(users.id, u.id));
  await revokeAllSessions(u.id);
  await audit(req, { action: 'MFA_ENABLE', entity: 'user', entityId: u.id, schoolId: u.schoolId });
  const [fresh] = await adminDb.select().from(users).where(eq(users.id, u.id));
  res.json({ ok: true, ...(await issueTokens(fresh)), user: publicUser(fresh, await schoolOf(fresh)) });
});

authRouter.post('/mfa/disable', authenticate, limiter, async (req, res) => {
  const body = parse(z.object({ password: z.string().max(128), code: z.string().regex(/^\d{6}$/) }), req.body);
  const u = await currentUser(req);
  if (config.mfaRequiredRoles.includes(u.role)) throw new HttpError(403, 'La double authentification est obligatoire pour votre profil');
  if (!u.mfaSecret || !(await verifyPassword(body.password, u.passwordHash)) || !verifyTotp(decrypt(u.mfaSecret), body.code)) throw badRequest('Mot de passe ou code incorrect');
  await adminDb.update(users).set({ mfaEnabled: false, mfaSecret: null }).where(eq(users.id, u.id));
  await revokeAllSessions(u.id);
  await audit(req, { action: 'MFA_DISABLE', entity: 'user', entityId: u.id, schoolId: u.schoolId });
  res.json({ ok: true });
});
