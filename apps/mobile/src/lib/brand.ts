/**
 * Marque blanche dans l'application mobile.
 *
 * Les couleurs sont lues dans l'objet `C` au moment du rendu. Pour ne jamais réinitialiser la navigation, le thème
 * est appliqué au démarrage depuis le cache local, puis actualisé en arrière-plan pour le lancement suivant.
 * Règle de choix : si tous les enfants sont dans le même établissement, sa marque ; sinon, celle de la plateforme.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { BASE } from './api';
import { C } from '../components/ui';

const KEY = 'kalanje_theme';
const ORIGIN = BASE.replace(/\/api\/?$/, '');

export const BRAND = {
  productName: 'Kalanjɛ', shortName: 'Kalanjɛ', welcome: 'La scolarité de tous vos enfants, dans votre poche.',
  logo: null as string | null, schoolName: null as string | null, showPoweredBy: true, supportPhone: null as string | null,
};

type Theme = {
  school: { id: string; name: string } | null;
  identity: { productName: string; shortName: string; showPoweredBy: boolean; supportPhone: string | null };
  colors: { primary: string; accent: string; background: string; surface: string; success: string; warning: string; danger: string };
  palette: Record<string, string>; sidebar: { background: string; foreground: string };
  login: { welcomeParent: string; showSchoolName: boolean };
  assets: { logo: string | null; logoOnDark: string | null; icon: string | null };
};

function apply(t: Theme) {
  C.brand = t.sidebar.background; C.onBrand = t.sidebar.foreground; C.brand600 = t.colors.primary; C.brand50 = t.palette['50'];
  C.accent = t.colors.accent; C.bg = t.colors.background; C.card = t.colors.surface;
  C.green = t.colors.success; C.amber = t.colors.warning; C.red = t.colors.danger;
  const logo = t.assets.logoOnDark ?? t.assets.icon ?? t.assets.logo;
  Object.assign(BRAND, {
    productName: t.identity.productName, shortName: t.identity.shortName, welcome: t.login.welcomeParent,
    logo: logo ? ORIGIN + logo : null, schoolName: t.login.showSchoolName ? t.school?.name ?? null : null,
    showPoweredBy: t.identity.showPoweredBy, supportPhone: t.identity.supportPhone,
  });
}

/** Au démarrage, avant le premier rendu : dernier thème connu (fonctionne hors connexion). */
export async function loadTheme() {
  try { const s = await AsyncStorage.getItem(KEY); if (s) apply(JSON.parse(s)); } catch { /* thème par défaut */ }
}

/** Actualisation en arrière-plan ; renvoie true si la marque a changé (appliquée au prochain lancement). */
export async function refreshTheme(schoolIds: string[]) {
  const ids = [...new Set(schoolIds)];
  try {
    const r = await fetch(`${BASE}/public/theme${ids.length === 1 ? `?school=${ids[0]}` : ''}`);
    if (!r.ok) return false;
    const t = (await r.json()) as Theme;
    const next = JSON.stringify(t);
    const prev = await AsyncStorage.getItem(KEY);
    if (prev === next) return false;
    await AsyncStorage.setItem(KEY, next);
    if (!prev) apply(t);
    return true;
  } catch { return false; }
}
