import type { DB } from '../db/index.js';
import { schema } from '../db/index.js';
import { periodsFor, settingsFor, slugify, TEMPLATES, type SchoolType } from './tenantTemplates.js';

/**
 * Crée un environnement d'établissement complet et prêt à l'emploi : paramètres adaptés au type,
 * année scolaire en cours et ses périodes, matières du programme (avec intitulés arabes pour les médersas).
 */
export async function provisionSchool(tx: DB, input: {
  name: string; code: string; type: SchoolType; slug?: string; city?: string; address?: string; phone?: string; email?: string; motto?: string; primaryColor?: string;
}, startYear = new Date().getMonth() >= 8 ? new Date().getFullYear() : new Date().getFullYear() - 1) {
  const [school] = await tx.insert(schema.schools).values({
    name: input.name, code: input.code.toUpperCase(), slug: input.slug ? slugify(input.slug) : slugify(input.name), type: input.type,
    city: input.city, address: input.address, phone: input.phone, email: input.email || null, motto: input.motto,
    settings: settingsFor(input.type, input.primaryColor),
  }).returning();
  const [year] = await tx.insert(schema.academicYears).values({
    schoolId: school.id, label: `${startYear}-${startYear + 1}`, startDate: `${startYear}-10-01`, endDate: `${startYear + 1}-06-30`, isCurrent: true,
  }).returning();
  const periods = await tx.insert(schema.periods).values(periodsFor(input.type, startYear).map((p) => ({ ...p, schoolId: school.id, yearId: year.id }))).returning();
  const subjects = await tx.insert(schema.subjects).values(TEMPLATES[input.type].subjects.map((s) => ({ ...s, schoolId: school.id }))).returning();
  return { school, year, periods, subjects, levels: TEMPLATES[input.type].levels };
}
