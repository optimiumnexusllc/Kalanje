import express, { type NextFunction, type Request, type Response } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import compression from 'compression';
import { rateLimit } from 'express-rate-limit';
import crypto from 'node:crypto';
import { config } from './config.js';
import { authenticate, dbContext } from './middleware/auth.js';
import { errorHandler } from './middleware/error.js';
import { authRouter } from './routes/auth.js';
import { structureRouter } from './routes/structure.js';
import { peopleRouter } from './routes/people.js';
import { academicsRouter } from './routes/academics.js';
import { lifeRouter } from './routes/life.js';
import { feesRouter } from './routes/fees.js';
import { parentRouter } from './routes/parent.js';
import { adminRouter } from './routes/admin.js';
import { publicRouter } from './routes/public.js';
import { syncAdminRouter, syncEnrollRouter, syncNodeRouter } from './routes/sync.js';
import { brandingPublicRouter, brandingRouter, receiveBrandAsset } from './routes/branding.js';
import { upload } from './middleware/upload.js';
import fs from 'node:fs';
import { adminPool } from './db/index.js';

/** Journal d'accès JSON (sans jeton, sans corps de requête, sans paramètres d'URL). */
function accessLog(req: Request, res: Response, next: NextFunction) {
  const id = (req.headers['x-request-id'] as string)?.slice(0, 64) || crypto.randomUUID();
  res.setHeader('X-Request-Id', id);
  const t0 = process.hrtime.bigint();
  res.on('finish', () => {
    if (config.isTest) return;
    console.log(JSON.stringify({
      t: new Date().toISOString(), id, m: req.method, p: req.path, s: res.statusCode,
      ms: Number((process.hrtime.bigint() - t0) / 1_000_000n), u: req.user?.id, r: req.user?.role, ip: req.ip, node: config.nodeId,
    }));
  });
  next();
}

const INTERNAL_PATHS = ['/api/public/tls-allowed', '/api/health'];

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1); // derrière le reverse proxy (Caddy / Nginx)
  app.use(accessLog);
  app.use(helmet({
    contentSecurityPolicy: { directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"], formAction: ["'none'"] } },
    crossOriginResourcePolicy: { policy: 'same-site' },
    strictTransportSecurity: { maxAge: 63072000, includeSubDomains: true, preload: true },
    referrerPolicy: { policy: 'no-referrer' },
  }));
  app.use((_req, res, next) => { res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()'); res.setHeader('Cache-Control', 'no-store'); next(); });
  app.use(cors({ origin: config.corsOrigins.includes('*') ? true : config.corsOrigins, exposedHeaders: ['Content-Disposition', 'X-Request-Id'], maxAge: 600 }));
  app.use(compression());
  app.use(rateLimit({ windowMs: 60_000, limit: config.isTest ? 100_000 : 300, standardHeaders: true, legacyHeaders: false, skip: (req) => req.path.startsWith('/api/sync/') || INTERNAL_PATHS.includes(req.path) }));
  // Appels internes du serveur web (autorisation des certificats) et sondes de santé : ils arrivent tous de la
  // même adresse (Caddy). Dans la limite générale, une rafale de noms inventés bloquerait les certificats légitimes.
  app.use(INTERNAL_PATHS, rateLimit({ windowMs: 60_000, limit: config.isTest ? 100_000 : 6000, standardHeaders: true, legacyHeaders: false }));

  app.get('/api/health', async (_req, res) => {
    await adminPool.query('select 1');
    res.json({ status: 'ok', role: config.nodeRole });
  });

  // Synchronisation machine-à-machine : corps volumineux autorisés, jeton d'instance
  app.use('/api/sync/enroll', express.json({ limit: '4kb' }), syncEnrollRouter);
  app.use('/api/sync', express.json({ limit: '20mb' }), syncNodeRouter);
  app.use(express.json({ limit: '1mb' }));
  app.use('/api/public', brandingPublicRouter);
  app.use('/api/public', publicRouter);
  app.use('/api/auth', authRouter);

  const api = express.Router();
  // Les fichiers sont reçus APRÈS l'authentification mais AVANT la transaction : un envoi lent (réseau mobile)
  // n'immobilise pas une connexion à la base. Les fichiers d'une requête refusée sont supprimés.
  const receiveFiles = upload.array('files', 5);
  api.use(authenticate, (req, res, next) => {
    if (req.method !== 'POST') return next();
    const mw = req.path === '/files' ? receiveFiles : req.path === '/branding/assets' ? receiveBrandAsset : null;
    if (!mw) return next();
    res.on('finish', () => {
      if (res.statusCode < 400) return;
      for (const f of (req.files as Express.Multer.File[] | undefined) ?? []) if (f.path) fs.rm(f.path, () => undefined);
    });
    mw(req, res, next);
  }, dbContext);
  api.use('/branding', brandingRouter);
  api.use('/parent', parentRouter);
  api.use('/admin', adminRouter);
  api.use('/sync-admin', syncAdminRouter);
  api.use(structureRouter);
  api.use(peopleRouter);
  api.use(academicsRouter);
  api.use(lifeRouter);
  api.use(feesRouter);
  app.use('/api', api);

  app.use('/api', (_req, res) => res.status(404).json({ error: 'Route inconnue' }));
  app.use(errorHandler);
  return app;
}
