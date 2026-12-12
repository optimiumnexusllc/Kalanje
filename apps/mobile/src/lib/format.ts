export const fmtDate = (d: string | Date | null | undefined, opts: Intl.DateTimeFormatOptions = { day: '2-digit', month: '2-digit', year: 'numeric' }) =>
  d ? new Date(typeof d === 'string' && d.length === 10 ? `${d}T12:00:00` : d).toLocaleDateString('fr-FR', opts) : '—';
export const fmtDateTime = (d: string | null | undefined) => (d ? new Date(d).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—');
export const fmtNum = (n: number | null | undefined, digits = 2) => (n === null || n === undefined ? '—' : n.toFixed(digits).replace('.', ','));
export const fmtMoney = (n: number, cur = 'FCFA') => `${String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ')} ${cur}`.trim();
export const DAYS = ['', 'Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi'];
export const TYPE_LABEL: Record<string, string> = { DEVOIR: 'Devoir', INTERROGATION: 'Interrogation', COMPOSITION: 'Composition' };
export const METHOD_LABEL: Record<string, string> = { ESPECES: 'Espèces', MOBILE_MONEY: 'Mobile money', VIREMENT: 'Virement', AUTRE: 'Autre' };
export const REL_LABEL: Record<string, string> = { PERE: 'Père', MERE: 'Mère', TUTEUR: 'Tuteur', AUTRE: 'Autre' };
export const gradeColor = (avg: number | null | undefined, scale = 20) => { if (avg === null || avg === undefined) return '#94a3b8'; const v = (avg / scale) * 20; return v >= 14 ? '#059669' : v >= 10 ? '#1e293b' : '#dc2626'; };
export const CHILD_COLORS = ['#047857', '#db2777', '#059669', '#d97706', '#7c3aed', '#0891b2'];
