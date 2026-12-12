/**
 * Moteur de marque blanche.
 *
 * Héritage à trois niveaux : valeurs par défaut Kalanjɛ → marque de la plateforme (revendeur, réseau, ministère)
 * → marque de l'établissement. La plateforme décide de ce que les établissements ont le droit de surcharger.
 * Le thème « effectif » (fusionné, palette calculée, contrastes vérifiés) est servi publiquement pour la
 * page de connexion et appliqué identiquement par la console, le portail, l'application mobile, les PDF et les SMS.
 */
import { z } from 'zod';
import { and, eq, isNotNull, isNull } from 'drizzle-orm';
import { adminDb, schema } from '../db/index.js';
import { resolveSender } from './smsSenders.js';

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Couleur au format #RRGGBB');
const assetId = z.string().uuid().nullable();
const url = z.string().url().max(300).refine((u) => /^https:\/\//.test(u), 'Lien https:// uniquement').nullable();

export const FONTS = ['Inter', 'Poppins', 'Nunito', 'Montserrat', 'Lato', 'Source Sans 3', 'Système'] as const;

export const zBranding = z.object({
  identity: z.object({
    productName: z.string().min(2).max(40),
    shortName: z.string().min(2).max(16),
    tagline: z.string().max(120),
    description: z.string().max(400),
    supportEmail: z.string().email().nullable(),
    supportPhone: z.string().max(30).nullable(),
    website: url,
    termsUrl: url,
    privacyUrl: url,
    showPoweredBy: z.boolean(),
  }).partial(),
  colors: z.object({
    primary: hex, accent: hex, sidebar: hex, background: hex, surface: hex,
    success: hex, warning: hex, danger: hex,
    /** Style de la barre latérale : couleur de marque, sombre, claire, ou couleur libre (sidebar). */
    sidebarStyle: z.enum(['brand', 'dark', 'light', 'custom']),
  }).partial(),
  typography: z.object({
    font: z.enum(FONTS),
    headingFont: z.enum(FONTS),
    baseSize: z.union([z.literal(14), z.literal(15), z.literal(16)]),
  }).partial(),
  shape: z.object({
    radius: z.enum(['none', 'sm', 'md', 'lg', 'xl']),
    density: z.enum(['compact', 'comfortable', 'spacious']),
    shadow: z.enum(['flat', 'soft', 'elevated']),
  }).partial(),
  assets: z.object({
    logo: assetId, logoOnDark: assetId, icon: assetId, favicon: assetId, loginBackground: assetId,
    signature: assetId, stamp: assetId,
  }).partial(),
  login: z.object({
    layout: z.enum(['split', 'centered', 'fullImage']),
    headline: z.string().max(120),
    subheadline: z.string().max(300),
    welcomeParent: z.string().max(160),
    showSchoolName: z.boolean(),
  }).partial(),
  documents: z.object({
    headerStyle: z.enum(['band', 'minimal', 'classic']),
    color: hex.nullable(),
    footerText: z.string().max(200),
    signatoryName: z.string().max(80),
    signatoryTitle: z.string().max(80),
    showLogo: z.boolean(),
    watermark: z.string().max(30).nullable(),
  }).partial(),
  communications: z.object({
    smsSender: z.string().regex(/^[A-Za-z0-9 ]{3,11}$/, '3 à 11 caractères alphanumériques (norme des opérateurs)'),
    emailFromName: z.string().max(60),
    emailSignature: z.string().max(400),
    smsSignature: z.string().max(30),
  }).partial(),
  pwa: z.object({ name: z.string().max(45), shortName: z.string().max(12), themeColor: hex }).partial(),
  advanced: z.object({ customCss: z.string().max(12_000) }).partial(),
  /** Niveau plateforme uniquement : ce que les établissements peuvent personnaliser. */
  permissions: z.object({
    schoolBranding: z.boolean(), schoolColors: z.boolean(), schoolLogos: z.boolean(), schoolFonts: z.boolean(),
    schoolLogin: z.boolean(), schoolDocuments: z.boolean(), schoolCommunications: z.boolean(),
    customDomains: z.boolean(), hidePoweredBy: z.boolean(), customCss: z.boolean(),
  }).partial(),
}).partial();

export type BrandingConfig = z.infer<typeof zBranding>;

export type Effective = { [K in keyof BrandingConfig]-?: Required<NonNullable<BrandingConfig[K]>> };

export const DEFAULT_BRANDING: Effective = {
  identity: {
    productName: 'Kalanjɛ', shortName: 'Kalanjɛ', tagline: 'L’école, les parents et les élèves, ensemble.',
    description: 'Écoles fondamentales, lycées, médersas et centres de formation : notes, bulletins, absences, frais et communication avec les familles, même sans connexion Internet.',
    supportEmail: null, supportPhone: null, website: null, termsUrl: null, privacyUrl: null, showPoweredBy: true,
  },
  colors: { primary: '#047857', accent: '#d4a017', sidebar: '#064e3b', background: '#f8fafc', surface: '#ffffff', success: '#059669', warning: '#d97706', danger: '#dc2626', sidebarStyle: 'brand' },
  typography: { font: 'Inter', headingFont: 'Inter', baseSize: 14 },
  shape: { radius: 'lg', density: 'comfortable', shadow: 'soft' },
  assets: { logo: null, logoOnDark: null, icon: null, favicon: null, loginBackground: null, signature: null, stamp: null },
  login: { layout: 'split', headline: 'L’école, les parents et les élèves, ensemble.', subheadline: '', welcomeParent: 'La scolarité de tous vos enfants, dans votre poche.', showSchoolName: true },
  documents: { headerStyle: 'band', color: null, footerText: '', signatoryName: '', signatoryTitle: 'Le chef d’établissement', showLogo: true, watermark: null },
  communications: { smsSender: 'Kalanje', emailFromName: 'Kalanjɛ', emailSignature: '', smsSignature: '' },
  pwa: { name: 'Kalanjɛ — Espace parents', shortName: 'Kalanjɛ', themeColor: '#064e3b' },
  advanced: { customCss: '' },
  permissions: {
    schoolBranding: true, schoolColors: true, schoolLogos: true, schoolFonts: true, schoolLogin: true,
    schoolDocuments: true, schoolCommunications: true, customDomains: true, hidePoweredBy: false, customCss: false,
  },
};
type Section = keyof Effective;

/** Sections qu'un établissement peut surcharger, selon les permissions de la plateforme. */
function allowedSections(p: Effective['permissions']): Section[] {
  if (!p.schoolBranding) return [];
  const s: Section[] = ['identity', 'shape', 'pwa'];
  if (p.schoolColors) s.push('colors');
  if (p.schoolLogos) s.push('assets');
  if (p.schoolFonts) s.push('typography');
  if (p.schoolLogin) s.push('login');
  if (p.schoolDocuments) s.push('documents');
  if (p.schoolCommunications) s.push('communications');
  if (p.customCss) s.push('advanced');
  return s;
}

const mergeSection = <T extends object>(base: T, over?: Partial<T> | null) => ({ ...base, ...Object.fromEntries(Object.entries(over ?? {}).filter(([, v]) => v !== undefined)) }) as T;

export function mergeBranding(platform: BrandingConfig = {}, school?: BrandingConfig | null) {
  const out = structuredClone(DEFAULT_BRANDING) as Effective;
  for (const k of Object.keys(out) as Section[]) (out as Record<Section, object>)[k] = mergeSection(out[k], platform[k] as never);
  if (school) {
    const allowed = allowedSections(out.permissions);
    for (const k of allowed) (out as Record<Section, object>)[k] = mergeSection(out[k], school[k] as never);
    // La mention « propulsé par » ne peut être masquée que si la plateforme l'autorise
    if (!out.permissions.hidePoweredBy) out.identity.showPoweredBy = platform.identity?.showPoweredBy ?? true;
  }
  return out;
}

// ─── Couleurs : palette, contraste ───
const toRgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const toHex = (rgb: number[]) => `#${rgb.map((c) => Math.round(Math.max(0, Math.min(255, c))).toString(16).padStart(2, '0')).join('')}`;
const mix = (a: string, b: string, t: number) => { const x = toRgb(a), y = toRgb(b); return toHex(x.map((v, i) => v + (y[i] - v) * t)); };
const lum = (h: string) => { const [r, g, b] = toRgb(h).map((c) => { const s = c / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
export const contrast = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
export const readableOn = (bg: string) => (contrast(bg, '#ffffff') >= contrast(bg, '#0f172a') ? '#ffffff' : '#0f172a');

/** Nuances 50 → 950 à partir d'une couleur (mélanges vers le blanc et vers un noir teinté). */
export function palette(base: string) {
  const dark = mix(base, '#000000', 0.55);
  return {
    50: mix(base, '#ffffff', 0.94), 100: mix(base, '#ffffff', 0.86), 200: mix(base, '#ffffff', 0.72), 300: mix(base, '#ffffff', 0.52),
    400: mix(base, '#ffffff', 0.25), 500: mix(base, '#ffffff', 0.08), 600: base, 700: mix(base, dark, 0.3), 800: mix(base, dark, 0.55),
    900: mix(base, dark, 0.78), 950: mix(base, dark, 0.92),
  };
}

/** Diagnostics d'accessibilité (WCAG 2.1 AA : 4,5 pour le texte, 3 pour les éléments d'interface). */
export function accessibility(e: Effective) {
  const sidebar = sidebarColor(e);
  const checks = [
    { id: 'primary-text', label: 'Texte blanc sur la couleur principale (boutons)', ratio: contrast(e.colors.primary, '#ffffff'), min: 4.5 },
    { id: 'primary-bg', label: 'Couleur principale sur le fond (liens)', ratio: contrast(e.colors.primary, e.colors.background), min: 3 },
    { id: 'sidebar', label: 'Texte de la barre latérale', ratio: contrast(sidebar, readableOn(sidebar)), min: 4.5 },
    { id: 'accent', label: 'Texte sur la couleur d’accent (badges)', ratio: contrast(e.colors.accent, readableOn(e.colors.accent)), min: 4.5 },
  ];
  return checks.map((c) => ({ ...c, ratio: Math.round(c.ratio * 100) / 100, ok: c.ratio >= c.min }));
}

export function sidebarColor(e: Effective) {
  switch (e.colors.sidebarStyle) {
    case 'dark': return '#0f172a';
    case 'light': return '#ffffff';
    case 'custom': return e.colors.sidebar;
    default: return palette(e.colors.primary)[900];
  }
}

// ─── CSS personnalisé : neutralisation des vecteurs d'exfiltration et d'injection ───
export function sanitizeCss(css: string) {
  return css
    .replace(/<\/?\s*style/gi, '')
    .replace(/@import[^;]*;?/gi, '')
    .replace(/url\s*\([^)]*\)/gi, 'none')
    .replace(/expression\s*\(/gi, '(')
    .replace(/(java|vb)script\s*:/gi, '')
    .replace(/-moz-binding[^;]*;?/gi, '')
    .replace(/behavior\s*:[^;]*;?/gi, '')
    .slice(0, 12_000);
}

export const assetUrl = (id: string | null) => (id ? `/api/public/brand-assets/${id}` : null);

/** Thème effectif prêt à appliquer par les interfaces. */
export function publicTheme(e: Effective, school: { id: string; name: string; slug: string; type: string; motto: string | null } | null) {
  const sidebar = sidebarColor(e);
  return {
    school, identity: e.identity, colors: e.colors, typography: e.typography, shape: e.shape, login: e.login, pwa: e.pwa,
    palette: palette(e.colors.primary), accentPalette: palette(e.colors.accent),
    sidebar: { background: sidebar, foreground: readableOn(sidebar), muted: readableOn(sidebar) === '#ffffff' ? 'rgba(255,255,255,0.72)' : '#475569' },
    onPrimary: readableOn(e.colors.primary),
    assets: Object.fromEntries(Object.entries(e.assets).filter(([k]) => !['signature', 'stamp'].includes(k)).map(([k, v]) => [k, assetUrl(v)])),
    customCss: e.permissions.customCss || !school ? sanitizeCss(e.advanced.customCss) : '',
    accessibility: accessibility(e),
  };
}

// ─── Chargement ───
export async function loadBranding(schoolId: string | null) {
  const [platform] = await adminDb.select().from(schema.brandings).where(isNull(schema.brandings.schoolId));
  const [school] = schoolId ? await adminDb.select().from(schema.brandings).where(eq(schema.brandings.schoolId, schoolId)) : [];
  return { platform: (platform?.config ?? {}) as BrandingConfig, school: (school?.config ?? null) as BrandingConfig | null, effective: mergeBranding(platform?.config as BrandingConfig, school?.config as BrandingConfig) };
}

/** Établissement désigné par un nom d'hôte : domaine personnalisé vérifié, ou sous-domaine de la plateforme. */
export async function schoolFromHost(host: string | undefined) {
  if (!host) return null;
  const h = host.toLowerCase().split(':')[0];
  const [d] = await adminDb.select({ schoolId: schema.customDomains.schoolId }).from(schema.customDomains)
    .where(and(eq(schema.customDomains.domain, h), isNotNull(schema.customDomains.verifiedAt)));
  if (d) return d.schoolId;
  const base = (process.env.DOMAIN ?? 'kalanje.com').toLowerCase();
  if (h.endsWith(`.${base}`)) {
    const sub = h.slice(0, -(base.length + 1));
    if (['www', 'admin', 'parents', 'api', 'app'].includes(sub)) return null;
    const [s] = await adminDb.select({ id: schema.schools.id }).from(schema.schools).where(eq(schema.schools.slug, sub));
    return s?.id ?? null;
  }
  return null;
}

/** Éléments de marque des documents PDF (logo, signature, cachet en PNG/JPEG). */
export async function documentBranding(schoolId: string) {
  const { effective: e } = await loadBranding(schoolId);
  const img = async (id: string | null) => {
    if (!id) return null;
    const [a] = await adminDb.select().from(schema.brandAssets).where(eq(schema.brandAssets.id, id));
    return a && ['image/png', 'image/jpeg'].includes(a.mimeType) ? a.data : null;
  };
  return {
    color: e.documents.color ?? e.colors.primary,
    accent: e.colors.accent,
    headerStyle: e.documents.headerStyle,
    logo: e.documents.showLogo ? await img(e.assets.logo) : null,
    signature: await img(e.assets.signature),
    stamp: await img(e.assets.stamp),
    signatoryName: e.documents.signatoryName,
    signatoryTitle: e.documents.signatoryTitle,
    footerText: e.documents.footerText,
    watermark: e.documents.watermark,
    productName: e.identity.productName,
    showPoweredBy: e.identity.showPoweredBy,
  };
}
export type DocBranding = Awaited<ReturnType<typeof documentBranding>>;

/**
 * Expéditeur SMS et signature d'un établissement. Un nom d'expéditeur n'est utilisé qu'une fois APPROUVÉ par
 * l'opérateur (registre sms_senders) ; en attendant, le SMS part sous l'expéditeur de la plateforme et la
 * signature reprend automatiquement le nom de l'établissement pour que les familles le reconnaissent.
 */
export async function smsBranding(schoolId: string | null) {
  const { platform, effective: e } = await loadBranding(schoolId);
  const platformDesired = mergeBranding(platform).communications.smsSender;
  const r = await resolveSender(schoolId, e.communications.smsSender, platformDesired);
  let signature = e.communications.smsSignature;
  if (!r.approved && !signature && schoolId) {
    const [s] = await adminDb.select({ name: schema.schools.name }).from(schema.schools).where(eq(schema.schools.id, schoolId));
    signature = (e.identity.shortName !== DEFAULT_BRANDING.identity.shortName ? e.identity.shortName : s?.name ?? '').slice(0, 30);
  }
  return { sender: r.sender, senderApproved: r.approved, senderStatus: r.status, desiredSender: e.communications.smsSender, signature, emailFromName: e.communications.emailFromName, emailSignature: e.communications.emailSignature };
}
