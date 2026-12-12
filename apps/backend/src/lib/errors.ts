export class HttpError extends Error {
  constructor(public status: number, message: string, public details?: unknown) {
    super(message);
  }
}
export const badRequest = (m = 'Requête invalide', d?: unknown) => new HttpError(400, m, d);
export const unauthorized = (m = 'Authentification requise') => new HttpError(401, m);
export const forbidden = (m = 'Accès refusé') => new HttpError(403, m);
export const notFound = (m = 'Ressource introuvable') => new HttpError(404, m);
export const conflict = (m = 'Conflit') => new HttpError(409, m);
