import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { and, eq, isNotNull } from 'drizzle-orm';
import { adminDb, schema } from '../db/index.js';
import { parse } from '../lib/validate.js';
import { notFound } from '../lib/errors.js';
import { config } from '../config.js';

/** Informations publiques minimales (marque de l'établissement sur la page de connexion). Aucune donnée personnelle. */
export const publicRouter = Router();
// tls-allowed est exclu : appelé par Caddy depuis une seule adresse, il a sa propre limite (app.ts)
publicRouter.use(rateLimit({ windowMs: 60_000, limit: config.isTest ? 10_000 : 60, standardHeaders: true, legacyHeaders: false, skip: (req) => req.path === '/tls-allowed' }));

publicRouter.get('/schools/:slug', async (req, res) => {
  const slug = parse(z.string().regex(/^[a-z0-9-]{3,40}$/), req.params.slug);
  const [s] = await adminDb.select({ name: schema.schools.name, slug: schema.schools.slug, type: schema.schools.type, city: schema.schools.city,
    motto: schema.schools.motto, settings: schema.schools.settings, isActive: schema.schools.isActive }).from(schema.schools).where(eq(schema.schools.slug, slug));
  if (!s || !s.isActive) throw notFound('Établissement inconnu');
  res.json({ name: s.name, slug: s.slug, type: s.type, city: s.city, motto: s.motto, primaryColor: s.settings.primaryColor ?? null, labels: s.settings.labels ?? null });
});

/**
 * Autorisation d'émission de certificat HTTPS « à la demande » (Caddy on_demand_tls) :
 * seuls les sous-domaines d'établissements existants obtiennent un certificat (anti-abus).
 */
publicRouter.get('/tls-allowed', async (req, res) => {
  const domain = String(req.query.domain ?? '').toLowerCase();
  const base = (process.env.DOMAIN ?? 'kalanje.com').toLowerCase();
  if (!domain.endsWith(`.${base}`)) {
    // Domaine personnalisé d'un établissement : certificat émis seulement après vérification DNS
    const [d] = await adminDb.select({ id: schema.customDomains.id }).from(schema.customDomains)
      .where(and(eq(schema.customDomains.domain, domain), isNotNull(schema.customDomains.verifiedAt)));
    return res.status(d ? 200 : 404).end();
  }
  const sub = domain.slice(0, -(base.length + 1));
  if (['www', 'admin', 'parents', 'api', 'app'].includes(sub)) return res.status(200).end();
  if (!/^[a-z0-9-]{3,40}$/.test(sub)) return res.status(404).end();
  const [s] = await adminDb.select({ id: schema.schools.id }).from(schema.schools).where(eq(schema.schools.slug, sub));
  res.status(s ? 200 : 404).end();
});
