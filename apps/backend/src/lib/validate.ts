import { z } from 'zod';
import { badRequest } from './errors.js';

export function parse<T extends z.ZodTypeAny>(schema: T, data: unknown): z.infer<T> {
  const r = schema.safeParse(data);
  if (!r.success) {
    throw badRequest('Données invalides', r.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })));
  }
  return r.data;
}

export const zId = z.string().uuid();
export const zDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date attendue au format AAAA-MM-JJ');
export const zTime = z.string().regex(/^\d{2}:\d{2}$/, 'Heure attendue au format HH:MM');
export const zPhone = z.string().regex(/^\+?[0-9 ]{8,20}$/, 'Numéro de téléphone invalide').transform((s) => s.replace(/\s/g, ''));
export const zPassword = z.string().min(8, 'Au moins 8 caractères');
