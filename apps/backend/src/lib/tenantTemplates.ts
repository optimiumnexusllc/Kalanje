import type { SchoolSettings } from '../db/schema.js';

export type SchoolType = 'PRESCOLAIRE' | 'FONDAMENTAL' | 'LYCEE' | 'FRANCO_ARABE' | 'CENTRE_FORMATION' | 'SUPERIEUR' | 'COMPLEXE';

interface SubjectTpl { name: string; nameAr?: string; code: string; color: string }
interface Template {
  label: string;
  settings: Omit<SchoolSettings, 'currency' | 'showRank'> & { showRank: boolean };
  periods: { name: string; from: string; to: string }[]; // MM-JJ, année N puis N+1
  levels: string[];
  subjects: SubjectTpl[];
}

const SCHOOL_LABELS = { student: 'Élève', students: 'Élèves', class: 'Classe', classes: 'Classes', teacher: 'Enseignant' };
const TRIMESTRES = [{ name: 'Trimestre 1', from: '10-01', to: '12-20' }, { name: 'Trimestre 2', from: '01-05', to: '03-28' }, { name: 'Trimestre 3', from: '04-06', to: '06-30' }];
const SEMESTRES = [{ name: 'Semestre 1', from: '10-01', to: '02-15' }, { name: 'Semestre 2', from: '02-16', to: '06-30' }];

const GENERAL: SubjectTpl[] = [
  { name: 'Mathématiques', code: 'MATH', color: '#2563eb' }, { name: 'Français', code: 'FR', color: '#dc2626' },
  { name: 'Anglais', code: 'ANG', color: '#7c3aed' }, { name: 'Physique-Chimie', code: 'PC', color: '#0891b2' },
  { name: 'Sciences de la Vie et de la Terre', code: 'SVT', color: '#16a34a' }, { name: 'Histoire-Géographie', code: 'HG', color: '#ca8a04' },
  { name: 'Éducation Civique et Morale', code: 'ECM', color: '#db2777' }, { name: 'Éducation Physique et Sportive', code: 'EPS', color: '#ea580c' },
];

/** Modèles par type d'établissement, conformes à l'organisation du système éducatif malien. */
export const TEMPLATES: Record<SchoolType, Template> = {
  PRESCOLAIRE: {
    label: 'Préscolaire (jardin d’enfants)',
    settings: { showRank: false, gradeScale: 10, periodLabel: 'Trimestre', periodType: 'TRIMESTRE', labels: { ...SCHOOL_LABELS, class: 'Section', classes: 'Sections' } },
    periods: TRIMESTRES, levels: ['Petite section', 'Moyenne section', 'Grande section'],
    subjects: [
      { name: 'Langage', code: 'LANG', color: '#dc2626' }, { name: 'Éveil mathématique', code: 'MATH', color: '#2563eb' },
      { name: 'Graphisme', code: 'GRAPH', color: '#7c3aed' }, { name: 'Activités artistiques', code: 'ART', color: '#db2777' },
      { name: 'Motricité', code: 'MOT', color: '#ea580c' },
    ],
  },
  FONDAMENTAL: {
    label: 'École fondamentale (1er et 2nd cycles)',
    settings: { showRank: true, gradeScale: 10, periodLabel: 'Trimestre', periodType: 'TRIMESTRE', labels: SCHOOL_LABELS },
    periods: TRIMESTRES, levels: ['1re année', '2e année', '3e année', '4e année', '5e année', '6e année', '7e année', '8e année', '9e année'],
    subjects: [
      { name: 'Lecture', code: 'LECT', color: '#dc2626' }, { name: 'Expression écrite', code: 'EXP', color: '#e11d48' },
      { name: 'Mathématiques', code: 'MATH', color: '#2563eb' }, { name: 'Sciences d’observation', code: 'SCI', color: '#16a34a' },
      { name: 'Histoire-Géographie', code: 'HG', color: '#ca8a04' }, { name: 'Éducation Civique et Morale', code: 'ECM', color: '#db2777' },
      { name: 'Langue nationale', code: 'LN', color: '#0d9488' }, { name: 'Éducation Physique et Sportive', code: 'EPS', color: '#ea580c' },
    ],
  },
  LYCEE: {
    label: 'Lycée (enseignement secondaire général)',
    settings: { showRank: true, gradeScale: 20, periodLabel: 'Trimestre', periodType: 'TRIMESTRE', labels: SCHOOL_LABELS },
    periods: TRIMESTRES, levels: ['10e', '11e', 'Terminale'],
    subjects: [...GENERAL, { name: 'Philosophie', code: 'PHILO', color: '#475569' }],
  },
  FRANCO_ARABE: {
    label: 'École franco-arabe / Médersa',
    settings: { showRank: true, gradeScale: 20, periodLabel: 'Trimestre', periodType: 'TRIMESTRE', labels: SCHOOL_LABELS, languages: ['fr', 'ar'] },
    periods: TRIMESTRES, levels: ['1re année', '2e année', '3e année', '4e année', '5e année', '6e année', '7e année', '8e année', '9e année'],
    subjects: [
      { name: 'Langue arabe', nameAr: 'اللغة العربية', code: 'AR', color: '#047857' },
      { name: 'Coran', nameAr: 'القرآن الكريم', code: 'CORAN', color: '#065f46' },
      { name: 'Éducation islamique', nameAr: 'التربية الإسلامية', code: 'EI', color: '#0f766e' },
      { name: 'Fiqh', nameAr: 'الفقه', code: 'FIQH', color: '#115e59' },
      { name: 'Hadith', nameAr: 'الحديث', code: 'HADITH', color: '#134e4a' },
      { name: 'Français', nameAr: 'اللغة الفرنسية', code: 'FR', color: '#dc2626' },
      { name: 'Mathématiques', nameAr: 'الرياضيات', code: 'MATH', color: '#2563eb' },
      { name: 'Sciences', nameAr: 'العلوم', code: 'SCI', color: '#16a34a' },
      { name: 'Histoire-Géographie', nameAr: 'التاريخ والجغرافيا', code: 'HG', color: '#ca8a04' },
    ],
  },
  CENTRE_FORMATION: {
    label: 'Centre de formation professionnelle',
    settings: { showRank: false, gradeScale: 20, periodLabel: 'Semestre', periodType: 'SEMESTRE',
      labels: { student: 'Apprenant', students: 'Apprenants', class: 'Promotion', classes: 'Promotions', teacher: 'Formateur' } },
    periods: SEMESTRES, levels: ['CAP 1re année', 'CAP 2e année', 'BT 1re année', 'BT 2e année', 'Formation qualifiante'],
    subjects: [
      { name: 'Pratique professionnelle', code: 'PRAT', color: '#ea580c' }, { name: 'Technologie', code: 'TECH', color: '#0891b2' },
      { name: 'Dessin technique', code: 'DESS', color: '#475569' }, { name: 'Mathématiques appliquées', code: 'MATH', color: '#2563eb' },
      { name: 'Français et communication', code: 'COM', color: '#dc2626' }, { name: 'Informatique', code: 'INFO', color: '#7c3aed' },
      { name: 'Entrepreneuriat', code: 'ENTR', color: '#ca8a04' }, { name: 'Hygiène, sécurité et environnement', code: 'HSE', color: '#16a34a' },
    ],
  },
  SUPERIEUR: {
    label: 'Enseignement supérieur / Institut',
    settings: { showRank: false, gradeScale: 20, periodLabel: 'Semestre', periodType: 'SEMESTRE',
      labels: { student: 'Étudiant', students: 'Étudiants', class: 'Promotion', classes: 'Promotions', teacher: 'Enseignant' } },
    periods: SEMESTRES, levels: ['Licence 1', 'Licence 2', 'Licence 3', 'Master 1', 'Master 2'],
    subjects: [
      { name: 'Unité fondamentale 1', code: 'UF1', color: '#2563eb' }, { name: 'Unité fondamentale 2', code: 'UF2', color: '#0891b2' },
      { name: 'Unité méthodologique', code: 'UM', color: '#7c3aed' }, { name: 'Unité transversale', code: 'UT', color: '#ca8a04' },
    ],
  },
  COMPLEXE: {
    label: 'Complexe scolaire (plusieurs cycles)',
    settings: { showRank: true, gradeScale: 20, periodLabel: 'Trimestre', periodType: 'TRIMESTRE', labels: SCHOOL_LABELS },
    periods: TRIMESTRES, levels: ['1re année', '2e année', '3e année', '4e année', '5e année', '6e année', '7e année', '8e année', '9e année', '10e', '11e', 'Terminale'],
    subjects: GENERAL,
  },
};

export const ALL_MODULES = { grades: true, homework: true, timetable: true, attendance: true, fees: true, messaging: true, announcements: true, onlinePayments: true, studentSpace: true };

export function settingsFor(type: SchoolType, primaryColor = '#0f5132'): SchoolSettings {
  const t = TEMPLATES[type];
  return { currency: 'FCFA', languages: ['fr'], primaryColor, modules: ALL_MODULES, ...t.settings };
}

/** Périodes de l'année scolaire commençant en `startYear` (rentrée d'octobre). */
export function periodsFor(type: SchoolType, startYear: number) {
  return TEMPLATES[type].periods.map((p, i) => {
    const y = (md: string) => (md >= '09-01' ? startYear : startYear + 1);
    return { name: p.name, position: i + 1, startDate: `${y(p.from)}-${p.from}`, endDate: `${y(p.to)}-${p.to}` };
  });
}

export const slugify = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
