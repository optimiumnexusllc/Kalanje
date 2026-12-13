/**
 * Marque blanche dans l'application mobile, appliquée EN DIRECT.
 *
 * Les couleurs sont lues dans l'objet `C` au moment du rendu. Quand la marque change, on met `C` à jour puis on
 * incrémente une révision de contexte : chaque écran abonné via `useBrand()` se redessine SUR PLACE — aucun
 * remontage, la navigation et la saisie en cours sont conservées.
 *
 * La marque suit l'établissement de l'enfant consulté (comme l'espace parents web), la plateforme avant connexion.
 * Chaque thème est mis en cache par établissement : changement instantané et fonctionnement hors connexion.
 * Le thème est revérifié à chaque retour de l'application au premier plan.
 */
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { BASE } from './api';
import { useChildren } from './children';
import { C, ink } from '../components/ui';

const ORIGIN = BASE.replace(/\/api\/?$/, '');
const DEFAULT_C = { ...C };

export const BRAND = {
  productName: 'Kalanjɛ', shortName: 'Kalanjɛ', welcome: 'La scolarité de tous vos enfants, dans votre poche.',
  logo: null as string | null, schoolName: null as string | null, showPoweredBy: true, supportPhone: null as string | null,
};
const DEFAULT_BRAND = { ...BRAND };

export type Theme = {
  school: { id: string; name: string } | null;
  identity: { productName: string; shortName: string; showPoweredBy: boolean; supportPhone: string | null };
  colors: { primary: string; accent: string; background: string; surface: string; success: string; warning: string; danger: string };
  palette: Record<string, string>; sidebar: { background: string; foreground: string };
  login: { welcomeParent: string; showSchoolName: boolean };
  assets: { logo: string | null; logoOnDark: string | null; icon: string | null };
};

const THEME_COLORS = ['primary', 'accent', 'background', 'surface', 'success', 'warning', 'danger'] as const;
// Couleur hexadécimale à 6 chiffres. Accepte « #047857 » ; refuse « #fff », « red », « #04785 ».
// https://regex101.com/?flavor=javascript&regex=%5E%23%5B0-9a-f%5D%7B6%7D%24&flags=gim&testString=%23047857%0A%23fff%0Ared%0A%2304785
const HEX = /^#[0-9a-f]{6}$/i;
const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null;

/**
 * Thème reçu du serveur ou relu du téléphone : vérifié avant usage. Un thème tronqué (cache d'une ancienne
 * version, réponse d'un proxy captif) laisserait sinon des couleurs indéfinies dans toute l'application.
 */
export function parseTheme(raw: string | null): Theme | null {
  if (!raw) return null;
  let t: unknown;
  try { t = JSON.parse(raw); } catch { return null; }
  if (!isRecord(t) || !isRecord(t.colors) || !isRecord(t.sidebar) || !isRecord(t.palette) || !isRecord(t.identity) || !isRecord(t.login) || !isRecord(t.assets)) return null;
  const colors = t.colors;
  if (!THEME_COLORS.every((k) => typeof colors[k] === 'string' && HEX.test(colors[k] as string))) return null;
  if (typeof t.sidebar.background !== 'string' || typeof t.sidebar.foreground !== 'string' || typeof t.palette['50'] !== 'string') return null;
  // Forme vérifiée champ par champ ci-dessus : la conversion ne fait que nommer le résultat.
  return t as unknown as Theme;
}

/** Traduit un thème du serveur dans les couleurs de l'application (fonction pure, testable). */
export function applyTheme(t: Theme | null) {
  Object.assign(C, DEFAULT_C);
  Object.assign(BRAND, DEFAULT_BRAND);
  if (!t) return;
  Object.assign(C, {
    brand: t.sidebar.background, onBrand: t.sidebar.foreground, brand50: t.palette['50'],
    accent: t.colors.accent, bg: t.colors.background, card: t.colors.surface, green: ink(t.colors.success, DEFAULT_C.green), amber: ink(t.colors.warning, DEFAULT_C.amber), red: ink(t.colors.danger, DEFAULT_C.red), brand600: ink(t.colors.primary, DEFAULT_C.brand600),
  });
  const logo = t.assets.logoOnDark ?? t.assets.icon ?? t.assets.logo;
  Object.assign(BRAND, {
    productName: t.identity.productName, shortName: t.identity.shortName, welcome: t.login.welcomeParent,
    logo: logo ? ORIGIN + logo : null, schoolName: t.login.showSchoolName ? t.school?.name ?? null : null,
    showPoweredBy: t.identity.showPoweredBy, supportPhone: t.identity.supportPhone,
  });
}

const key = (school: string | null) => `kalanje_theme:${school ?? 'platform'}`;
type Ctx = { rev: number; ready: boolean };
const BrandCtx = createContext<Ctx>({ rev: 0, ready: false });

/** À appeler dans chaque écran : il se redessine quand la marque change. */
export function useBrand() {
  const { rev } = useContext(BrandCtx);
  return { C, BRAND, rev };
}
export const useBrandReady = () => useContext(BrandCtx).ready;

export function BrandProvider({ children }: { children: ReactNode }) {
  const { current } = useChildren();
  const school = current?.school.id ?? null;
  const [state, setState] = useState<Ctx>({ rev: 0, ready: false });
  const shown = useRef<string | null | undefined>(undefined);

  const show = useCallback((raw: string | null) => {
    if (raw === shown.current) return;
    shown.current = raw;
    applyTheme(parseTheme(raw));
    setState((s) => ({ rev: s.rev + 1, ready: true }));
  }, []);

  const refresh = useCallback(async (sid: string | null) => {
    try {
      const r = await fetch(`${BASE}/public/theme${sid ? `?school=${sid}` : ''}`);
      if (!r.ok) return;
      const raw = await r.text();
      if (!parseTheme(raw)) return; // réponse inattendue (portail captif, proxy) : le thème en cache est conservé
      await AsyncStorage.setItem(key(sid), raw);
      if (sid === schoolRef.current) show(raw);
    } catch { /* hors connexion : on garde le thème en cache */ }
  }, [show]);
  const schoolRef = useRef(school);
  schoolRef.current = school;

  // Changement d'enfant (donc d'établissement) : thème en cache immédiatement, puis version à jour
  useEffect(() => {
    let alive = true;
    AsyncStorage.getItem(key(school)).then((raw) => { if (alive) show(raw); })
      .catch(() => alive && show(null))
      .finally(() => refresh(school));
    return () => { alive = false; };
  }, [school]); // eslint-disable-line react-hooks/exhaustive-deps

  // Retour au premier plan : la direction a peut-être changé la marque
  useEffect(() => {
    const sub = AppState.addEventListener('change', (st) => { if (st === 'active') refresh(schoolRef.current); });
    return () => sub.remove();
  }, [refresh]);

  return <BrandCtx.Provider value={state}>{children}</BrandCtx.Provider>;
}
