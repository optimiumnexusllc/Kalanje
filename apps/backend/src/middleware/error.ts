import type { NextFunction, Request, Response } from 'express';
import { HttpError } from '../lib/errors.js';

export function errorHandler(err: unknown, _req: Request, res: Response, _next: NextFunction) {
  if (err instanceof HttpError) {
    return res.status(err.status).json({ error: err.message, details: err.details });
  }
  const e = err as { code?: string; message?: string; type?: string; cause?: { code?: string } };
  const pgCode = e.code ?? e.cause?.code;
  if (pgCode === '23505') return res.status(409).json({ error: 'Cette valeur existe déjà (doublon)' });
  if (pgCode === '23503') return res.status(409).json({ error: 'Opération impossible : élément lié à d’autres données' });
  if (pgCode === '22P02') return res.status(400).json({ error: 'Identifiant invalide' });
  if (e.type === 'entity.parse.failed') return res.status(400).json({ error: 'JSON invalide' });
  if (e.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: 'Fichier trop volumineux' });
  console.error(err);
  res.status(500).json({ error: 'Erreur interne du serveur' });
}
