import { z } from 'zod';

const COMMON = new Set(['password', 'motdepasse', '123456789', '1234567890', 'azerty123', 'qwerty123', 'bamako2026', 'bamako123', 'mali2026',
  'mali12345', 'kalanje', 'password1', 'admin1234', 'iloveyou1', 'bonjour123', 'soleil123', 'ecole2026', 'parent2026']);

/** Politique de mot de passe : 10 caractères minimum, lettres et chiffres, pas de mot de passe courant. */
export const zStrongPassword = z.string()
  .min(10, 'Au moins 10 caractères')
  .max(128, 'Au plus 128 caractères')
  .refine((p) => /[A-Za-zÀ-ÿ]/.test(p) && /\d/.test(p), 'Doit contenir des lettres et des chiffres')
  .refine((p) => !COMMON.has(p.toLowerCase().replace(/[^a-z0-9]/g, '')), 'Mot de passe trop courant')
  .refine((p) => !/^(.)\1+$/.test(p), 'Mot de passe trop simple');
