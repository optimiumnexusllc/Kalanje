import type { NextFunction, Request, Response } from 'express';
import { config } from '../config.js';
import { adminPool, withContext } from '../db/index.js';
import { HttpError, forbidden, unauthorized } from '../lib/errors.js';
import { verifyAccessToken, type AuthUser, type Role } from '../lib/tokens.js';

/** Vérifie le jeton d'accès (signature, émetteur, audience, expiration, type). */
export function authenticate(req: Request, _res: Response, next: NextFunction) {
  const h = req.headers.authorization;
  const token = h?.startsWith('Bearer ') ? h.slice(7) : undefined;
  if (!token) return next(unauthorized());
  try {
    req.user = verifyAccessToken(token);
    next();
  } catch {
    next(unauthorized('Session expirée, veuillez vous reconnecter'));
  }
}

/**
 * Pour chaque requête authentifiée :
 *  1. révocation instantanée : compte actif et version de jeton identique à celle de la base ;
 *  2. double authentification obligatoire pour les rôles sensibles ;
 *  3. ouverture d'une transaction sur le rôle restreint, avec le contexte (utilisateur, rôle, établissements)
 *     que les politiques Row-Level Security de PostgreSQL appliquent à chaque ligne lue ou écrite.
 *  La transaction est validée juste avant l'envoi de la réponse (annulée en cas d'erreur).
 */
export async function dbContext(req: Request, res: Response, next: NextFunction) {
  try {
    const u = req.user!;
    const r = await adminPool.query(
      `SELECT is_active, token_version, mfa_enabled, role, school_id,
              CASE WHEN role = 'PARENT' THEN app_parent_schools(id) ELSE NULL END AS parent_schools
       FROM users WHERE id = $1`, [u.id]);
    const row = r.rows[0];
    if (!row || !row.is_active || row.token_version !== u.tv || row.role !== u.role) throw unauthorized('Session révoquée, veuillez vous reconnecter');
    if (config.mfaRequiredRoles.includes(u.role) && !row.mfa_enabled) {
      throw new HttpError(403, 'La double authentification est obligatoire pour votre profil. Activez-la dans « Sécurité ».', { code: 'MFA_SETUP_REQUIRED' });
    }
    const tenants: string[] = u.role === 'PARENT' ? (row.parent_schools ?? []) : row.school_id ? [row.school_id] : [];
    await withContext({ userId: u.id, role: u.role, tenantIds: tenants }, (finish) => {
      const end = res.end.bind(res) as (...a: unknown[]) => Response;
      // Validation de la transaction AVANT l'émission de la réponse : un client qui relit immédiatement voit ses écritures.
      res.end = ((...args: unknown[]) => {
        const ok = res.statusCode < 400;
        finish(ok).then((committed) => {
          // Échec de la validation (conflit, contrainte différée…) : ne jamais annoncer un succès non enregistré.
          if (ok && !committed && !res.headersSent) {
            res.statusCode = 500;
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.removeHeader('Content-Length');
            return end(JSON.stringify({ error: 'L’enregistrement n’a pas pu être validé, réessayez' }));
          }
          return end(...args);
        }, () => end(...args));
        return res;
      }) as Response['end'];
      res.on('close', () => { finish(false).catch(() => undefined); });
      next();
    });
  } catch (e) { next(e); }
}

export const requireRole = (...roles: Role[]) => (req: Request, _res: Response, next: NextFunction) => {
  if (!req.user) return next(unauthorized());
  if (!roles.includes(req.user.role)) return next(forbidden());
  next();
};

export const STAFF: Role[] = ['SUPER_ADMIN', 'SCHOOL_ADMIN', 'TEACHER'];
export const ADMINS: Role[] = ['SUPER_ADMIN', 'SCHOOL_ADMIN'];

export function me(req: Request): AuthUser {
  if (!req.user) throw unauthorized();
  return req.user;
}
