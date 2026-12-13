import jwt from 'jsonwebtoken';
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { config } from '../config.js';

export type Role = 'SUPER_ADMIN' | 'SCHOOL_ADMIN' | 'TEACHER' | 'PARENT' | 'STUDENT';
export interface AuthUser { id: string; role: Role; schoolId: string | null; tv: number }

const ISSUER = 'kalanje';
const AUD = 'kalanje-api';

export const hashPassword = (p: string) => bcrypt.hash(p, config.isTest ? 4 : 12);
export const verifyPassword = (p: string, h: string) => bcrypt.compare(p, h);
/** Empreinte factice : un identifiant inconnu coûte autant de temps qu'un vrai (pas d'énumération des comptes). */
export const DUMMY_HASH = bcrypt.hashSync('dummy-password-for-timing', 4);

export function signAccessToken(u: AuthUser) {
  return jwt.sign({ role: u.role, schoolId: u.schoolId, tv: u.tv, typ: 'access' }, config.jwtSecret, {
    algorithm: 'HS256', subject: u.id, issuer: ISSUER, audience: AUD, jwtid: crypto.randomUUID(),
    expiresIn: config.accessTokenTtl as jwt.SignOptions['expiresIn'],
  });
}

export function verifyAccessToken(token: string): AuthUser {
  const p = jwt.verify(token, config.jwtSecret, { algorithms: ['HS256'], issuer: ISSUER, audience: AUD }) as jwt.JwtPayload;
  if (p.typ !== 'access') throw new Error('type de jeton invalide');
  return { id: String(p.sub), role: p.role as Role, schoolId: (p.schoolId as string) ?? null, tv: Number(p.tv ?? 0) };
}

/** Jeton intermédiaire de 5 minutes entre le mot de passe et le code de double authentification. */
export const signMfaToken = (userId: string) =>
  jwt.sign({ typ: 'mfa' }, config.jwtRefreshSecret, { algorithm: 'HS256', subject: userId, issuer: ISSUER, audience: AUD, expiresIn: '5m' });
export function verifyMfaToken(token: string) {
  const p = jwt.verify(token, config.jwtRefreshSecret, { algorithms: ['HS256'], issuer: ISSUER, audience: AUD }) as jwt.JwtPayload;
  if (p.typ !== 'mfa') throw new Error('type de jeton invalide');
  return String(p.sub);
}

export const randomToken = (bytes = 48) => crypto.randomBytes(bytes).toString('base64url');
export const sha256 = (s: string) => crypto.createHash('sha256').update(s).digest('hex');

/** Mot de passe provisoire lisible (sans caractères ambigus), 12 caractères, lettres et chiffres garantis. */
export function tempPassword(len = 12) {
  const letters = 'ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz', digits = '23456789', all = letters + digits;
  const pick = (s: string) => s[crypto.randomInt(s.length)];
  const chars = [pick(letters), pick(digits), ...Array.from({ length: len - 2 }, () => pick(all))];
  for (let i = chars.length - 1; i > 0; i--) { const j = crypto.randomInt(i + 1); [chars[i], chars[j]] = [chars[j], chars[i]]; }
  return chars.join('');
}

export const otpCode = () => String(crypto.randomInt(100000, 1000000));
