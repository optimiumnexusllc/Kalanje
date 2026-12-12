/**
 * Crée le premier super-administrateur.
 * Usage : docker compose exec api node dist/cli/create-super-admin.js admin@kalanje.com "Prénom" "NOM"
 * Un mot de passe provisoire est généré et affiché une seule fois ; il devra être changé à la première connexion,
 * puis la double authentification sera exigée.
 */
import { adminDb, adminPool, appPool, schema } from '../db/index.js';
import { hashPassword, tempPassword } from '../lib/tokens.js';

const [email, firstName = 'Admin', lastName = 'KALANJE'] = process.argv.slice(2);
if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
  console.error('Usage : create-super-admin.js <email> [prénom] [nom]');
  process.exit(1);
}
const password = tempPassword(16);
try {
  await adminDb.insert(schema.users).values({ role: 'SUPER_ADMIN', email: email.toLowerCase(), firstName, lastName, passwordHash: await hashPassword(password), mustChangePassword: true });
  console.log(`✔ Super-administrateur créé : ${email}\n  Mot de passe provisoire (affiché une seule fois) : ${password}`);
} catch (e) {
  console.error('Échec :', (e as Error).message);
  process.exitCode = 1;
} finally {
  await adminPool.end(); await appPool.end();
}
