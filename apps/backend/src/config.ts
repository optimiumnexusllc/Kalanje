import 'dotenv/config';
import crypto from 'node:crypto';

const num = (v: string | undefined, d: number) => (v ? Number(v) : d);
const isProd = process.env.NODE_ENV === 'production';
const isTest = process.env.NODE_ENV === 'test';

export const config = {
  isProd, isTest,
  port: num(process.env.PORT, 4000),
  /** Connexion du rôle applicatif restreint (soumis à la RLS). */
  databaseUrl: process.env.DATABASE_URL ?? 'postgres://kalanje_app:app_dev_password@localhost:5432/kalanje',
  /** Connexion propriétaire : migrations, synchronisation, tâches système. Jamais utilisée pour servir une requête utilisateur. */
  databaseAdminUrl: process.env.DATABASE_ADMIN_URL ?? 'postgres://kalanje:kalanje@localhost:5432/kalanje',
  corsOrigins: (process.env.CORS_ORIGINS ?? 'http://localhost:5173,http://localhost:5174').split(',').map((s) => s.trim()).filter(Boolean),
  jwtSecret: process.env.JWT_SECRET ?? 'dev-access-secret-change-me-dev-access-secret',
  jwtRefreshSecret: process.env.JWT_REFRESH_SECRET ?? 'dev-refresh-secret-change-me-dev-refresh-secret',
  /** Clé de chiffrement des secrets au repos (MFA…) : 32 octets en base64. Identique sur le central et les instances locales. */
  encryptionKey: process.env.ENCRYPTION_KEY ?? '',
  accessTokenTtl: process.env.ACCESS_TOKEN_TTL ?? '15m',
  refreshTokenDays: num(process.env.REFRESH_TOKEN_DAYS, 30),
  /** Rôles pour lesquels la double authentification est obligatoire. */
  mfaRequiredRoles: (process.env.MFA_REQUIRED_ROLES ?? (isProd ? 'SUPER_ADMIN,SCHOOL_ADMIN' : '')).split(',').map((s) => s.trim()).filter(Boolean),
  uploadDir: process.env.UPLOAD_DIR ?? './uploads',
  maxUploadMb: num(process.env.MAX_UPLOAD_MB, 10),
  sms: {
    provider: process.env.SMS_PROVIDER ?? 'console',
    url: process.env.SMS_HTTP_URL ?? '',
    token: process.env.SMS_HTTP_TOKEN ?? '',
    sender: process.env.SMS_SENDER ?? 'Kalanje',
    /** API d'enregistrement des noms d'expéditeur du fournisseur (vide = validation manuelle par le super-administrateur). */
    senderApiUrl: process.env.SMS_SENDER_API_URL ?? '',
    senderApiToken: process.env.SMS_SENDER_API_TOKEN ?? process.env.SMS_HTTP_TOKEN ?? '',
  },
  smtp: {
    host: process.env.SMTP_HOST ?? '',
    port: num(process.env.SMTP_PORT, 587),
    user: process.env.SMTP_USER ?? '',
    pass: process.env.SMTP_PASS ?? '',
    from: process.env.MAIL_FROM ?? 'Kalanje <no-reply@kalanje.com>',
  },
  expoPushEnabled: (process.env.EXPO_PUSH_ENABLED ?? 'true') === 'true',
  // ─── Mode hybride ───
  /** central = serveur VPS ; edge = instance locale installée dans l'établissement. */
  nodeRole: (process.env.NODE_ROLE ?? 'central') as 'central' | 'edge',
  /** Identifiant du nœud : « central » ou l'identifiant fourni lors de l'enrôlement de l'instance locale. */
  nodeId: process.env.NODE_ID ?? 'central',
  centralUrl: (process.env.CENTRAL_URL ?? '').replace(/\/$/, ''),
  /** Adresse publique de ce serveur (ex. https://api.kalanje.com), communiquée aux instances locales enrôlées. */
  publicUrl: (process.env.PUBLIC_URL ?? '').replace(/\/$/, ''),
  /** Portail des familles et des élèves (retour après un paiement en ligne). Par défaut : api.<domaine> → parents.<domaine>. */
  /**
   * Passerelles en bac à sable (simulateur, comptes de test des opérateurs) proposées aux familles.
   * Interdit par défaut en production : un parent pourrait sinon solder ses frais sans argent réel.
   * À activer uniquement sur un serveur de démonstration (PAYMENT_SANDBOX_FOR_FAMILIES=true).
   */
  paymentSandboxForFamilies: (process.env.PAYMENT_SANDBOX_FOR_FAMILIES ?? (process.env.NODE_ENV === 'production' ? 'false' : 'true')) === 'true',
  parentsUrl: (process.env.PARENTS_URL ?? (process.env.PUBLIC_URL ?? '').replace('://api.', '://parents.')).replace(/\/$/, ''),
  /** Script d'installation tout-en-un (commande d'enrôlement des instances locales). */
  installScriptUrl: process.env.INSTALL_SCRIPT_URL ?? 'https://raw.githubusercontent.com/optimiumnexusllc/Kalanje/main/install.sh',
  syncToken: process.env.SYNC_TOKEN ?? '',
  syncIntervalSec: num(process.env.SYNC_INTERVAL_SEC, 30),
  /** Le serveur central envoie les push/SMS/e-mails ; une instance locale peut le faire si elle dispose d'Internet ou d'un modem SMS. */
  dispatchNotifications: (process.env.DISPATCH_NOTIFICATIONS ?? ((process.env.NODE_ROLE ?? 'central') === 'central' ? 'true' : 'false')) === 'true',
  workersEnabled: (process.env.WORKERS_ENABLED ?? (isTest ? 'false' : 'true')) === 'true',
};

export function validateConfig() {
  const errors: string[] = [];
  if (isProd) {
    if (config.jwtSecret.length < 32 || config.jwtSecret.includes('change-me')) errors.push('JWT_SECRET : au moins 32 caractères aléatoires');
    if (config.jwtRefreshSecret.length < 32 || config.jwtRefreshSecret.includes('change-me')) errors.push('JWT_REFRESH_SECRET : au moins 32 caractères aléatoires');
    if (config.jwtSecret === config.jwtRefreshSecret) errors.push('JWT_SECRET et JWT_REFRESH_SECRET doivent différer');
    if (Buffer.from(config.encryptionKey, 'base64').length !== 32) errors.push('ENCRYPTION_KEY : 32 octets encodés en base64 (openssl rand -base64 32)');
    if (config.corsOrigins.includes('*')) errors.push('CORS_ORIGINS : listez explicitement les domaines autorisés');
  }
  if (config.nodeRole === 'edge' && (!config.centralUrl || !config.syncToken || config.nodeId === 'central')) {
    errors.push('Mode edge : CENTRAL_URL, SYNC_TOKEN et NODE_ID (fournis à l’enrôlement) sont obligatoires');
  }
  if (config.nodeRole === 'edge' && isProd && !config.centralUrl.startsWith('https://')) errors.push('CENTRAL_URL doit être en https://');
  if (errors.length) throw new Error(`Configuration invalide :\n - ${errors.join('\n - ')}`);
}

/** Clé AES-256 effective (dérivée d'une phrase en développement uniquement). */
export const encryptionKey = (): Buffer => {
  const raw = Buffer.from(config.encryptionKey, 'base64');
  return raw.length === 32 ? raw : crypto.createHash('sha256').update(config.encryptionKey || 'kalanje-dev-only-key').digest();
};
