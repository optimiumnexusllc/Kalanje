/**
 * Moteur de thème (marque blanche) côté interface.
 *
 * Le thème « effectif » est calculé par le serveur (/api/public/theme) ; ce module le traduit en variables CSS
 * consommées par Tailwind (--color-brand-*, --radius-*, --spacing, --font-sans…). Les variables peuvent être posées
 * sur <html> (toute l'application) ou sur un conteneur (aperçu en direct du studio de personnalisation).
 * Les polices sont embarquées (aucun CDN) : l'instance locale fonctionne sans Internet.
 */
export type Palette = Record<'50' | '100' | '200' | '300' | '400' | '500' | '600' | '700' | '800' | '900' | '950', string>;

export type Theme = {
  school: { id: string; name: string; slug: string; type: string; motto: string | null } | null;
  identity: { productName: string; shortName: string; tagline: string; description: string; supportEmail: string | null; supportPhone: string | null; website: string | null; termsUrl: string | null; privacyUrl: string | null; showPoweredBy: boolean };
  colors: { primary: string; accent: string; sidebar: string; background: string; surface: string; success: string; warning: string; danger: string; sidebarStyle: 'brand' | 'dark' | 'light' | 'custom' };
  typography: { font: FontName; headingFont: FontName; baseSize: 14 | 15 | 16 };
  shape: { radius: 'none' | 'sm' | 'md' | 'lg' | 'xl'; density: 'compact' | 'comfortable' | 'spacious'; shadow: 'flat' | 'soft' | 'elevated' };
  login: { layout: 'split' | 'centered' | 'fullImage'; headline: string; subheadline: string; welcomeParent: string; showSchoolName: boolean };
  pwa: { name: string; shortName: string; themeColor: string };
  palette: Palette; accentPalette: Palette;
  sidebar: { background: string; foreground: string; muted: string };
  onPrimary: string;
  assets: { logo: string | null; logoOnDark: string | null; icon: string | null; favicon: string | null; loginBackground: string | null };
  customCss: string;
  accessibility: { id: string; label: string; ratio: number; min: number; ok: boolean }[];
};

export const FONTS = ['Inter', 'Poppins', 'Nunito', 'Montserrat', 'Lato', 'Source Sans 3', 'Système'] as const;
export type FontName = (typeof FONTS)[number];

const FONT_STACK: Record<FontName, string> = {
  Inter: '"Inter Variable", "Inter"', Poppins: '"Poppins"', Nunito: '"Nunito Variable"', Montserrat: '"Montserrat Variable"',
  Lato: '"Lato"', 'Source Sans 3': '"Source Sans 3 Variable"', Système: '',
};
const FALLBACK = 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, "Noto Sans", "Noto Naskh Arabic", sans-serif';
export const fontStack = (f: FontName) => [FONT_STACK[f], FALLBACK].filter(Boolean).join(', ');

/** Chargement à la demande des polices embarquées (une seule fois chacune). */
const loaded = new Set<string>();
export function loadFont(f: FontName) {
  if (loaded.has(f)) return;
  loaded.add(f);
  const imports: Record<FontName, () => Promise<unknown>> = {
    Inter: () => import('@fontsource-variable/inter'),
    Poppins: () => Promise.all([import('@fontsource/poppins/400.css'), import('@fontsource/poppins/500.css'), import('@fontsource/poppins/600.css'), import('@fontsource/poppins/700.css')]),
    Nunito: () => import('@fontsource-variable/nunito'),
    Montserrat: () => import('@fontsource-variable/montserrat'),
    Lato: () => Promise.all([import('@fontsource/lato/400.css'), import('@fontsource/lato/700.css')]),
    'Source Sans 3': () => import('@fontsource-variable/source-sans-3'),
    Système: () => Promise.resolve(),
  };
  imports[f]().catch(() => loaded.delete(f));
}

// ─── Couleurs (même algorithme que le serveur, pour l'aperçu instantané) ───
const toRgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const toHex = (rgb: number[]) => `#${rgb.map((c) => Math.round(Math.max(0, Math.min(255, c))).toString(16).padStart(2, '0')).join('')}`;
const mix = (a: string, b: string, t: number) => { const x = toRgb(a), y = toRgb(b); return toHex(x.map((v, i) => v + (y[i] - v) * t)); };
const lum = (h: string) => { const [r, g, b] = toRgb(h).map((c) => { const s = c / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
export const isHex = (h: string) => /^#[0-9a-fA-F]{6}$/.test(h);
export const contrast = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
export const readableOn = (bg: string) => (contrast(bg, '#ffffff') >= contrast(bg, '#0f172a') ? '#ffffff' : '#0f172a');
export function palette(base: string): Palette {
  const dark = mix(base, '#000000', 0.55);
  return {
    50: mix(base, '#ffffff', 0.94), 100: mix(base, '#ffffff', 0.86), 200: mix(base, '#ffffff', 0.72), 300: mix(base, '#ffffff', 0.52),
    400: mix(base, '#ffffff', 0.25), 500: mix(base, '#ffffff', 0.08), 600: base, 700: mix(base, dark, 0.3), 800: mix(base, dark, 0.55),
    900: mix(base, dark, 0.78), 950: mix(base, dark, 0.92),
  };
}
export function sidebarOf(c: Theme['colors']) {
  const bg = c.sidebarStyle === 'dark' ? '#0f172a' : c.sidebarStyle === 'light' ? '#ffffff' : c.sidebarStyle === 'custom' ? c.sidebar : palette(c.primary)[900];
  const fg = readableOn(bg);
  return { background: bg, foreground: fg, muted: fg === '#ffffff' ? 'rgba(255,255,255,0.72)' : '#475569' };
}
export function accessibilityOf(c: Theme['colors']) {
  const sb = sidebarOf(c).background;
  return [
    { id: 'primary-text', label: 'Texte blanc sur la couleur principale (boutons)', ratio: contrast(c.primary, '#ffffff'), min: 4.5 },
    { id: 'primary-bg', label: 'Couleur principale sur le fond (liens, icônes)', ratio: contrast(c.primary, c.background), min: 3 },
    { id: 'sidebar', label: 'Texte de la barre latérale', ratio: contrast(sb, readableOn(sb)), min: 4.5 },
    { id: 'accent', label: 'Texte sur la couleur d’accent (badges)', ratio: contrast(c.accent, readableOn(c.accent)), min: 4.5 },
  ].map((x) => ({ ...x, ratio: Math.round(x.ratio * 100) / 100, ok: x.ratio >= x.min }));
}

const RADII: Record<Theme['shape']['radius'], Record<string, string>> = {
  none: { sm: '0', md: '0', lg: '0', xl: '0', '2xl': '0', '3xl': '0' },
  sm: { sm: '0.125rem', md: '0.1875rem', lg: '0.25rem', xl: '0.375rem', '2xl': '0.5rem', '3xl': '0.75rem' },
  md: { sm: '0.1875rem', md: '0.3125rem', lg: '0.375rem', xl: '0.5rem', '2xl': '0.75rem', '3xl': '1rem' },
  lg: { sm: '0.25rem', md: '0.375rem', lg: '0.5rem', xl: '0.75rem', '2xl': '1rem', '3xl': '1.5rem' },
  xl: { sm: '0.375rem', md: '0.625rem', lg: '0.875rem', xl: '1.125rem', '2xl': '1.5rem', '3xl': '2rem' },
};
const SPACING = { compact: '0.225rem', comfortable: '0.25rem', spacious: '0.28rem' };
const SHADOWS = {
  flat: { xs: 'none', sm: 'none', md: 'none', lg: 'none' },
  soft: { xs: '0 1px 2px 0 rgb(0 0 0 / 0.05)', sm: '0 1px 3px 0 rgb(0 0 0 / 0.1), 0 1px 2px -1px rgb(0 0 0 / 0.1)', md: '0 4px 6px -1px rgb(0 0 0 / 0.1), 0 2px 4px -2px rgb(0 0 0 / 0.1)', lg: '0 10px 15px -3px rgb(0 0 0 / 0.1), 0 4px 6px -4px rgb(0 0 0 / 0.1)' },
  elevated: { xs: '0 1px 3px 0 rgb(15 23 42 / 0.10)', sm: '0 4px 12px -2px rgb(15 23 42 / 0.12), 0 2px 4px -2px rgb(15 23 42 / 0.08)', md: '0 10px 24px -6px rgb(15 23 42 / 0.18)', lg: '0 20px 40px -12px rgb(15 23 42 / 0.25)' },
};

/** Variables CSS d'un thème (applicables à <html> ou à un conteneur d'aperçu). */
export function themeVars(t: Pick<Theme, 'colors' | 'typography' | 'shape'>): Record<string, string> {
  const p = palette(t.colors.primary), a = palette(t.colors.accent), sb = sidebarOf(t.colors);
  const v: Record<string, string> = {};
  for (const [k, c] of Object.entries(p)) v[`--color-brand-${k}`] = c;
  v['--color-accent'] = t.colors.accent;
  v['--color-gold-50'] = a[50]; v['--color-gold-100'] = a[100]; v['--color-gold-500'] = a[600]; v['--color-gold-600'] = a[700]; v['--color-gold-700'] = a[800];
  v['--color-on-brand'] = readableOn(t.colors.primary);
  v['--color-on-accent'] = readableOn(t.colors.accent);
  v['--color-sidebar'] = sb.background; v['--color-sidebar-fg'] = sb.foreground; v['--color-sidebar-muted'] = sb.muted;
  v['--color-sidebar-hover'] = sb.foreground === '#ffffff' ? 'rgba(255,255,255,0.10)' : p[50];
  v['--color-sidebar-active'] = sb.foreground === '#ffffff' ? 'rgba(255,255,255,0.16)' : p[100];
  v['--color-sidebar-active-fg'] = sb.foreground === '#ffffff' ? '#ffffff' : p[800];
  v['--color-app-bg'] = t.colors.background; v['--color-surface'] = t.colors.surface;
  v['--color-success'] = t.colors.success; v['--color-warning'] = t.colors.warning; v['--color-danger'] = t.colors.danger;
  v['--font-sans'] = fontStack(t.typography.font); v['--font-heading'] = fontStack(t.typography.headingFont);
  v['--k-base-size'] = `${(t.typography.baseSize / 14) * 100}%`;
  for (const [k, r] of Object.entries(RADII[t.shape.radius])) v[`--radius-${k}`] = r;
  v['--spacing'] = SPACING[t.shape.density];
  for (const [k, s] of Object.entries(SHADOWS[t.shape.shadow])) v[`--shadow-${k}`] = s;
  return v;
}

let applied: string[] = [];
/** Applique un thème à toute l'application : variables, polices, favicon, titre, CSS personnalisé. */
export function applyTheme(t: Theme, title?: string) {
  const root = document.documentElement;
  const vars = themeVars(t);
  applied.forEach((k) => root.style.removeProperty(k));
  for (const [k, v] of Object.entries(vars)) root.style.setProperty(k, v);
  applied = Object.keys(vars);
  root.style.fontSize = vars['--k-base-size'];
  loadFont(t.typography.font); loadFont(t.typography.headingFont);
  const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]') ?? Object.assign(document.head.appendChild(document.createElement('meta')), { name: 'theme-color' });
  meta.content = t.pwa.themeColor;
  const icon = t.assets.favicon ?? t.assets.icon;
  const link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
  if (link) { link.href = icon ?? '/logo.svg'; link.type = icon ? '' : 'image/svg+xml'; }
  if (title) document.title = title;
  let style = document.getElementById('k-custom-css') as HTMLStyleElement | null;
  if (t.customCss) {
    if (!style) { style = document.createElement('style'); style.id = 'k-custom-css'; document.head.appendChild(style); }
    style.textContent = t.customCss;
  } else style?.remove();
}

export const DEFAULT_THEME: Theme = {
  school: null,
  identity: { productName: 'Kalanjɛ', shortName: 'Kalanjɛ', tagline: 'L’école, les parents et les élèves, ensemble.', description: '', supportEmail: null, supportPhone: null, website: null, termsUrl: null, privacyUrl: null, showPoweredBy: true },
  colors: { primary: '#047857', accent: '#d4a017', sidebar: '#064e3b', background: '#f8fafc', surface: '#ffffff', success: '#059669', warning: '#d97706', danger: '#dc2626', sidebarStyle: 'brand' },
  typography: { font: 'Inter', headingFont: 'Inter', baseSize: 14 },
  shape: { radius: 'lg', density: 'comfortable', shadow: 'soft' },
  login: { layout: 'split', headline: 'L’école, les parents et les élèves, ensemble.', subheadline: '', welcomeParent: 'La scolarité de tous vos enfants, dans votre poche.', showSchoolName: true },
  pwa: { name: 'Kalanjɛ', shortName: 'Kalanjɛ', themeColor: '#064e3b' },
  palette: palette('#047857'), accentPalette: palette('#d4a017'),
  sidebar: { background: '#064e3b', foreground: '#ffffff', muted: 'rgba(255,255,255,0.72)' }, onPrimary: '#ffffff',
  assets: { logo: null, logoOnDark: null, icon: null, favicon: null, loginBackground: null },
  customCss: '', accessibility: [],
};

/** Préréglages de marque inspirés du Mali. */
export const PRESETS: { id: string; name: string; hint: string; colors: Partial<Theme['colors']>; font?: FontName }[] = [
  { id: 'kalanje', name: 'Émeraude & or', hint: 'Identité Kalanjɛ', colors: { primary: '#047857', accent: '#d4a017', sidebarStyle: 'brand', background: '#f8fafc' } },
  { id: 'niger', name: 'Fleuve Niger', hint: 'Bleu profond, sable', colors: { primary: '#1d4ed8', accent: '#e0a526', sidebarStyle: 'brand', background: '#f8fafc' } },
  { id: 'djenne', name: 'Terre de Djenné', hint: 'Ocre, banco', colors: { primary: '#b45309', accent: '#0f766e', sidebarStyle: 'custom', sidebar: '#451a03', background: '#fdfaf5' }, font: 'Nunito' },
  { id: 'bogolan', name: 'Bogolan', hint: 'Brun, crème', colors: { primary: '#7c4a1e', accent: '#c2410c', sidebarStyle: 'dark', background: '#faf7f2' }, font: 'Lato' },
  { id: 'indigo', name: 'Indigo de Ségou', hint: 'Teinture indigo', colors: { primary: '#3730a3', accent: '#f59e0b', sidebarStyle: 'brand', background: '#f8fafc' }, font: 'Poppins' },
  { id: 'sahel', name: 'Coucher sur le Sahel', hint: 'Bordeaux, or', colors: { primary: '#9f1239', accent: '#d97706', sidebarStyle: 'brand', background: '#fffbfb' }, font: 'Montserrat' },
  { id: 'medersa', name: 'Médersa', hint: 'Vert, blanc, or', colors: { primary: '#166534', accent: '#ca8a04', sidebarStyle: 'light', background: '#f7fbf7' }, font: 'Source Sans 3' },
  { id: 'ardoise', name: 'Institutionnel', hint: 'Ardoise sobre', colors: { primary: '#334155', accent: '#0ea5e9', sidebarStyle: 'dark', background: '#f8fafc' } },
];
