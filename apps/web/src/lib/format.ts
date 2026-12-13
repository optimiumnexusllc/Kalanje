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
export const gradeColor = (avg: number | null | undefined, scale = 20) => { if (avg === null || avg === undefined) return 'text-slate-400'; const v = (avg / scale) * 20; return v >= 14 ? 'text-emerald-600' : v >= 10 ? 'text-slate-800' : 'text-red-600'; };
