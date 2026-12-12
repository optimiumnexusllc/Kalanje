import { Router, type Request } from 'express';
import multer from 'multer';
import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import { z } from 'zod';
import { and, desc, eq, isNull } from 'drizzle-orm';
import { adminDb, db, schema } from '../db/index.js';
import { parse, zId } from '../lib/validate.js';
import { badRequest, forbidden, notFound } from '../lib/errors.js';
import { ADMINS, me, requireRole } from '../middleware/auth.js';
import { audit } from '../lib/audit.js';
import { DEFAULT_BRANDING, loadBranding, mergeBranding, publicTheme, sanitizeCss, schoolFromHost, smsBranding, zBranding, type BrandingConfig } from '../lib/branding.js';
import { decideSender, listSenders, requestSender, syncSenderRequests } from '../lib/smsSenders.js';
import { sendPdf, senderLetterPdf } from '../lib/pdf.js';

const { brandings, brandingHistory, brandAssets, customDomains, schools } = schema;

// ═══ Public : thème, images, manifeste (aucune donnée personnelle) ═══
export const brandingPublicRouter = Router();

async function themeFor(req: Request) {
  const q = req.query as Record<string, string | undefined>;
  let schoolId: string | null = null;
  if (q.school && /^[0-9a-f-]{36}$/i.test(q.school)) schoolId = q.school;
  else if (q.school && /^[a-z0-9-]{3,40}$/.test(q.school)) {
    const [s] = await adminDb.select({ id: schools.id }).from(schools).where(eq(schools.slug, q.school));
    schoolId = s?.id ?? null;
  } else {
    schoolId = await schoolFromHost(q.host ?? (req.headers['x-forwarded-host'] as string) ?? req.hostname);
  }
  const [s] = schoolId ? await adminDb.select().from(schools).where(eq(schools.id, schoolId)) : [];
  const { effective } = await loadBranding(s?.isActive ? s.id : null);
  return publicTheme(effective, s?.isActive ? { id: s.id, name: s.name, slug: s.slug, type: s.type, motto: s.motto } : null);
}

brandingPublicRouter.get('/theme', async (req, res) => {
  const theme = await themeFor(req);
  const etag = `"${crypto.createHash('sha1').update(JSON.stringify(theme)).digest('base64url')}"`;
  res.setHeader('Cache-Control', 'public, max-age=60');
  res.setHeader('ETag', etag);
  if (req.headers['if-none-match'] === etag) return res.status(304).end();
  res.json(theme);
});

brandingPublicRouter.get('/manifest.webmanifest', async (req, res) => {
  const t = await themeFor(req);
  const icon = t.assets.icon ?? t.assets.logo;
  res.setHeader('Content-Type', 'application/manifest+json');
  res.setHeader('Cache-Control', 'public, max-age=300');
  res.json({
    name: t.school ? `${t.school.name} — ${t.pwa.shortName}` : t.pwa.name, short_name: t.pwa.shortName, lang: 'fr', start_url: '/', display: 'standalone',
    background_color: t.colors.background, theme_color: t.pwa.themeColor,
    icons: icon ? [{ src: icon, sizes: '512x512', type: 'image/png', purpose: 'any maskable' }] : [{ src: '/logo.svg', sizes: 'any', type: 'image/svg+xml' }],
  });
});

brandingPublicRouter.get('/brand-assets/:id', async (req, res) => {
  const [a] = await adminDb.select().from(brandAssets).where(eq(brandAssets.id, parse(zId, req.params.id)));
  if (!a) throw notFound();
  res.setHeader('Content-Type', a.mimeType);
  res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  res.setHeader('ETag', `"${a.sha256}"`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  res.end(a.data);
});

// ═══ Administration de la marque ═══
export const brandingRouter = Router();
brandingRouter.use(requireRole(...ADMINS));

type Scope = 'platform' | 'school';
function scopeOf(req: Request): { scope: Scope; schoolId: string | null } {
  const scope = (req.query.scope ?? req.body?.scope ?? 'school') as Scope;
  if (scope === 'platform') {
    if (me(req).role !== 'SUPER_ADMIN') throw forbidden('La marque de la plateforme est réservée au super-administrateur');
    return { scope, schoolId: null };
  }
  const sid = me(req).role === 'SUPER_ADMIN' ? (req.headers['x-school-id'] as string) || (req.query.schoolId as string) : me(req).schoolId;
  if (!sid) throw badRequest('Précisez l’établissement');
  return { scope: 'school', schoolId: sid };
}

const rowFor = async (schoolId: string | null) =>
  (await db.select().from(brandings).where(schoolId ? eq(brandings.schoolId, schoolId) : isNull(brandings.schoolId)))[0];

brandingRouter.get('/', async (req, res) => {
  const { scope, schoolId } = scopeOf(req);
  const row = await rowFor(schoolId);
  const { platform, effective } = await loadBranding(schoolId);
  const [school] = schoolId ? await db.select().from(schools).where(eq(schools.id, schoolId)) : [];
  res.json({
    scope, config: row?.config ?? {}, version: row?.version ?? 0, updatedAt: row?.updatedAt ?? null,
    defaults: scope === 'platform' ? DEFAULT_BRANDING : mergeBranding(platform), effective,
    permissions: effective.permissions,
    sms: await smsBranding(schoolId),
    theme: publicTheme(effective, school ? { id: school.id, name: school.name, slug: school.slug, type: school.type, motto: school.motto } : null),
  });
});

/** Vérifie qu'un établissement ne surcharge que ce que la plateforme autorise. */
function enforcePermissions(cfg: BrandingConfig, perms: typeof DEFAULT_BRANDING.permissions) {
  const blocked: string[] = [];
  const drop = (k: keyof BrandingConfig, ok: boolean) => { if (cfg[k] && !ok) { delete cfg[k]; blocked.push(k); } };
  if (!perms.schoolBranding) return { cfg: {}, blocked: ['tout'] };
  drop('colors', perms.schoolColors); drop('assets', perms.schoolLogos); drop('typography', perms.schoolFonts);
  drop('login', perms.schoolLogin); drop('documents', perms.schoolDocuments); drop('communications', perms.schoolCommunications);
  drop('advanced', perms.customCss); delete cfg.permissions;
  if (cfg.identity?.showPoweredBy === false && !perms.hidePoweredBy) { delete cfg.identity.showPoweredBy; blocked.push('identity.showPoweredBy'); }
  return { cfg, blocked };
}

async function assetsBelong(cfg: BrandingConfig, schoolId: string | null) {
  const ids = Object.values(cfg.assets ?? {}).filter((v): v is string => !!v);
  for (const id of ids) {
    const [a] = await db.select({ schoolId: brandAssets.schoolId }).from(brandAssets).where(eq(brandAssets.id, id));
    if (!a || (a.schoolId !== schoolId && a.schoolId !== null)) throw badRequest('Image inconnue ou d’un autre établissement');
  }
}

async function save(req: Request, schoolId: string | null, cfgIn: BrandingConfig, action: string) {
  let cfg = structuredClone(cfgIn);
  let blocked: string[] = [];
  if (schoolId) ({ cfg, blocked } = enforcePermissions(cfg, (await loadBranding(null)).effective.permissions));
  if (cfg.advanced?.customCss) cfg.advanced.customCss = sanitizeCss(cfg.advanced.customCss);
  await assetsBelong(cfg, schoolId);
  const cur = await rowFor(schoolId);
  const version = (cur?.version ?? 0) + 1;
  const [row] = cur
    ? await db.update(brandings).set({ config: cfg as Record<string, unknown>, version, updatedBy: me(req).id, updatedAt: new Date() }).where(eq(brandings.id, cur.id)).returning()
    : await db.insert(brandings).values({ schoolId, config: cfg as Record<string, unknown>, version, updatedBy: me(req).id }).returning();
  await db.insert(brandingHistory).values({ brandingId: row.id, schoolId, version, config: cfg as Record<string, unknown>, createdBy: me(req).id });
  await audit(req, { action, entity: 'branding', entityId: row.id, schoolId, after: { version, sections: Object.keys(cfg), blocked } });
  // Nouveau nom d'expéditeur SMS : demande d'enregistrement créée automatiquement (soumise au fournisseur par le worker)
  let senderRequest = null;
  if (cfg.communications?.smsSender) {
    senderRequest = await requestSender(schoolId, cfg.communications.smsSender, me(req).id);
    if (senderRequest?.status === 'PENDING') await audit(req, { action: 'SMS_SENDER_REQUESTED', entity: 'sms_sender', entityId: senderRequest.id, schoolId, after: { sender: senderRequest.sender } });
  }
  return { version, blocked, senderStatus: senderRequest?.status ?? null };
}

brandingRouter.put('/', async (req, res) => {
  const { schoolId } = scopeOf(req);
  const cfg = parse(zBranding, req.body?.config ?? {});
  res.json(await save(req, schoolId, cfg, 'BRANDING_UPDATE'));
});

brandingRouter.post('/reset', async (req, res) => {
  const { schoolId } = scopeOf(req);
  res.json(await save(req, schoolId, {}, 'BRANDING_RESET'));
});

brandingRouter.get('/history', async (req, res) => {
  const { schoolId } = scopeOf(req);
  const row = await rowFor(schoolId);
  if (!row) return res.json([]);
  const h = await db.select({ id: brandingHistory.id, version: brandingHistory.version, createdAt: brandingHistory.createdAt, createdBy: brandingHistory.createdBy, config: brandingHistory.config })
    .from(brandingHistory).where(eq(brandingHistory.brandingId, row.id)).orderBy(desc(brandingHistory.version)).limit(30);
  res.json(h.map((x) => ({ ...x, sections: Object.keys(x.config) })));
});

brandingRouter.post('/restore/:id', async (req, res) => {
  const { schoolId } = scopeOf(req);
  const [h] = await db.select().from(brandingHistory).where(eq(brandingHistory.id, parse(zId, req.params.id)));
  if (!h || h.schoolId !== schoolId) throw notFound();
  res.json(await save(req, schoolId, parse(zBranding, h.config), 'BRANDING_RESTORE'));
});

// ─── Images de marque ───
const ASSET_KINDS = ['logo', 'logoOnDark', 'icon', 'favicon', 'loginBackground', 'signature', 'stamp'] as const;
const MAX: Record<string, number> = { loginBackground: 1_500_000, default: 600_000 };
const sniff = (b: Buffer) =>
  b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) ? 'image/png'
  : b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff ? 'image/jpeg'
  : b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP' ? 'image/webp'
  : b.subarray(0, 4).equals(Buffer.from([0, 0, 1, 0])) ? 'image/x-icon' : null;

/** Réception en mémoire, avant l'ouverture de la transaction (voir app.ts). */
export const receiveBrandAsset = multer({ storage: multer.memoryStorage(), limits: { fileSize: 1_500_000, files: 1 } }).single('file');

/**
 * Dépôt d'une image. Formats matriciels uniquement (PNG, JPEG, WebP, ICO) : le SVG est refusé car il peut contenir du script.
 * Le type est déterminé par la signature binaire, jamais par l'extension ou l'en-tête envoyé.
 */
brandingRouter.post('/assets', async (req, res) => {
  const { schoolId } = scopeOf(req);
  const kind = parse(z.enum(ASSET_KINDS), req.body?.kind);
  const f = req.file;
  if (!f) throw badRequest('Aucun fichier reçu');
  const mime = sniff(f.buffer);
  if (!mime) throw badRequest('Formats acceptés : PNG, JPEG, WebP ou ICO (le SVG est refusé pour raison de sécurité)');
  if (f.size > (MAX[kind] ?? MAX.default)) throw badRequest(`Image trop lourde (maximum ${Math.round((MAX[kind] ?? MAX.default) / 1000)} Ko)`);
  if (['signature', 'stamp'].includes(kind) && !['image/png', 'image/jpeg'].includes(mime)) throw badRequest('Signature et cachet : PNG (fond transparent conseillé) ou JPEG');
  const sha = crypto.createHash('sha256').update(f.buffer).digest('hex');
  const [a] = await db.insert(brandAssets).values({ schoolId, kind, mimeType: mime, size: f.size, sha256: sha, data: f.buffer, createdBy: me(req).id }).returning({ id: brandAssets.id });
  await audit(req, { action: 'BRANDING_ASSET_UPLOAD', entity: 'brand_asset', entityId: a.id, schoolId, after: { kind, size: f.size, mime } });
  res.status(201).json({ id: a.id, url: `/api/public/brand-assets/${a.id}`, mimeType: mime, size: f.size });
});

// ─── Domaines personnalisés ───
const zDomain = z.string().toLowerCase().regex(/^(?=.{4,253}$)([a-z0-9](-?[a-z0-9])*\.)+[a-z]{2,}$/, 'Nom de domaine invalide')
  .refine((d) => !d.endsWith(`.${process.env.DOMAIN ?? 'kalanje.com'}`) && d !== (process.env.DOMAIN ?? 'kalanje.com'), 'Utilisez votre propre domaine');

brandingRouter.get('/domains', async (req, res) => {
  const { schoolId } = scopeOf(req);
  if (!schoolId) return res.json([]);
  const rows = await db.select().from(customDomains).where(eq(customDomains.schoolId, schoolId));
  res.json(rows.map((d) => ({ ...d, dns: { cname: { name: d.domain, value: `parents.${process.env.DOMAIN ?? 'kalanje.com'}` }, txt: { name: `_kalanje.${d.domain}`, value: `kalanje-verification=${d.verificationToken}` } } })));
});

brandingRouter.post('/domains', async (req, res) => {
  const { schoolId } = scopeOf(req);
  if (!schoolId) throw badRequest('Un domaine personnalisé appartient à un établissement');
  if (!(await loadBranding(null)).effective.permissions.customDomains) throw forbidden('Les domaines personnalisés ne sont pas activés sur cette plateforme');
  const domain = parse(zDomain, req.body?.domain);
  const [d] = await db.insert(customDomains).values({ schoolId, domain, verificationToken: crypto.randomBytes(18).toString('base64url') }).returning();
  await audit(req, { action: 'DOMAIN_ADD', entity: 'custom_domain', entityId: d.id, schoolId, after: { domain } });
  res.status(201).json(d);
});

/** Vérification de propriété : enregistrement TXT _kalanje.<domaine> = kalanje-verification=<jeton>. */
brandingRouter.post('/domains/:id/verify', async (req, res) => {
  const { schoolId } = scopeOf(req);
  const [d] = await db.select().from(customDomains).where(and(eq(customDomains.id, parse(zId, req.params.id)), eq(customDomains.schoolId, schoolId!)));
  if (!d) throw notFound();
  let records: string[] = [];
  try { records = (await dns.resolveTxt(`_kalanje.${d.domain}`)).map((r) => r.join('')); } catch { /* pas encore propagé */ }
  const ok = records.includes(`kalanje-verification=${d.verificationToken}`);
  if (ok && !d.verifiedAt) {
    await db.update(customDomains).set({ verifiedAt: new Date() }).where(eq(customDomains.id, d.id));
    await audit(req, { action: 'DOMAIN_VERIFIED', entity: 'custom_domain', entityId: d.id, schoolId, after: { domain: d.domain } });
  }
  res.json({ verified: ok || !!d.verifiedAt, found: records.length });
});

brandingRouter.delete('/domains/:id', async (req, res) => {
  const { schoolId } = scopeOf(req);
  await db.delete(customDomains).where(and(eq(customDomains.id, parse(zId, req.params.id)), eq(customDomains.schoolId, schoolId!)));
  await audit(req, { action: 'DOMAIN_REMOVE', entity: 'custom_domain', entityId: req.params.id, schoolId });
  res.status(204).end();
});

// ─── Noms d'expéditeur SMS ───
/** Lettre de demande d'enregistrement du nom d'expéditeur, pré-remplie, à signer et transmettre au fournisseur SMS. */
brandingRouter.get('/sms-sender/letter.pdf', async (req, res) => {
  const { schoolId } = scopeOf(req);
  const sms = await smsBranding(schoolId);
  const [school] = schoolId ? await db.select().from(schools).where(eq(schools.id, schoolId)) : [];
  const { effective } = await loadBranding(schoolId);
  sendPdf(res, `demande-expediteur-${sms.desiredSender.replace(/\s/g, '-')}.pdf`, (doc) => senderLetterPdf(doc, {
    sender: sms.desiredSender, organisation: school?.name ?? effective.identity.productName, address: school?.address ?? null, city: school?.city ?? null,
    phone: school?.phone ?? effective.identity.supportPhone, email: school?.email ?? effective.identity.supportEmail,
    signatoryName: effective.documents.signatoryName, signatoryTitle: effective.documents.signatoryTitle, productName: effective.identity.productName,
  }));
});

/** Super-administrateur : toutes les demandes de la plateforme. */
brandingRouter.get('/sms-senders', requireRole('SUPER_ADMIN'), async (req, res) => {
  const st = typeof req.query.status === 'string' && req.query.status ? req.query.status.split(',') : undefined;
  res.json((await listSenders(st as never)).map(({ r, schoolName }) => ({ ...r, schoolName: schoolName ?? 'Plateforme' })));
});

brandingRouter.post('/sms-senders/:id/decision', requireRole('SUPER_ADMIN'), async (req, res) => {
  const body = parse(z.object({ status: z.enum(['APPROVED', 'REJECTED', 'REVOKED']), reason: z.string().max(300).nullish(), providerRef: z.string().max(100).nullish() }), req.body);
  if (body.status === 'REJECTED' && !body.reason) throw badRequest('Indiquez le motif du refus : il est affiché à l’établissement');
  const r = await decideSender(parse(zId, req.params.id), body.status, { reason: body.reason, providerRef: body.providerRef, userId: me(req).id });
  if (!r) throw notFound();
  await audit(req, { action: `SMS_SENDER_${body.status}`, entity: 'sms_sender', entityId: r.id, schoolId: r.schoolId, after: { sender: r.sender, reason: body.reason ?? null } });
  res.json(r);
});

/** Super-administrateur : soumettre maintenant les demandes au fournisseur et relever les décisions. */
brandingRouter.post('/sms-senders/sync', requireRole('SUPER_ADMIN'), async (_req, res) => {
  res.json(await syncSenderRequests());
});
