export const fmtDate = (d: string | Date | null | undefined, opts: Intl.DateTimeFormatOptions = { day: '2-digit', month: '2-digit', year: 'numeric' }) =>
  d ? new Date(typeof d === 'string' && d.length === 10 ? `${d}T12:00:00` : d).toLocaleDateString('fr-FR', opts) : '—';
export const fmtDateTime = (d: string | Date | null | undefined) => (d ? new Date(d).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' }) : '—');
export const fmtNum = (n: number | null | undefined, digits = 2) => (n === null || n === undefined ? '—' : n.toLocaleString('fr-FR', { minimumFractionDigits: digits, maximumFractionDigits: digits }));
export const fmtMoney = (n: number, cur = 'FCFA') => `${n.toLocaleString('fr-FR')} ${cur}`;
export const today = () => new Date().toISOString().slice(0, 10);
export const fmtSize = (b: number) => (b > 1e6 ? `${(b / 1e6).toFixed(1)} Mo` : `${Math.ceil(b / 1e3)} Ko`);
export const DAYS = ['', 'Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi'];
export const ROLE_LABEL: Record<string, string> = { SUPER_ADMIN: 'Super-admin', SCHOOL_ADMIN: 'Administration', TEACHER: 'Enseignant', PARENT: 'Parent' };
export const REL_LABEL: Record<string, string> = { PERE: 'Père', MERE: 'Mère', TUTEUR: 'Tuteur', AUTRE: 'Autre' };
export const TYPE_LABEL: Record<string, string> = { DEVOIR: 'Devoir', INTERROGATION: 'Interrogation', COMPOSITION: 'Composition' };
export const METHOD_LABEL: Record<string, string> = { ESPECES: 'Espèces', MOBILE_MONEY: 'Mobile money', VIREMENT: 'Virement', CARTE: 'Carte bancaire', AUTRE: 'Autre' };
/** Couleur selon la note, quel que soit le barème (/10, /20…). */
export const gradeColor = (avg: number | null | undefined, scale = 20) => { if (avg === null || avg === undefined) return 'text-slate-500'; const v = (avg / scale) * 20; return v >= 14 ? 'text-emerald-700' : v >= 10 ? 'text-slate-800' : 'text-red-600'; };

/**
 * Couleur de texte lisible tirée d'une couleur de matière ou de marque : assombrie jusqu'à un contraste
 * d'au moins 4,6:1 sur fond blanc (WCAG 1.4.3), la teinte restant reconnaissable.
 */
export function ink(hex: string | null | undefined, fallback = '#334155') {
  if (!hex || !/^#[0-9a-f]{6}$/i.test(hex)) return fallback;
  const lum = (r: number, g: number, b: number) => [r, g, b].map((c) => { const v = c / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
  let [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  for (let k = 0; k < 20 && 1.05 / (lum(r, g, b) + 0.05) < 4.6; k++) [r, g, b] = [r, g, b].map((c) => Math.round(c * 0.88));
  return `#${[r, g, b].map((c) => c.toString(16).padStart(2, '0')).join('')}`;
}
