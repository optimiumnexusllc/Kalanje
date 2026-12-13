import type { Request } from 'express';
import { and, eq, inArray } from 'drizzle-orm';
import { db, schema } from '../db/index.js';
import { badRequest, forbidden, notFound } from './errors.js';
import type { AuthUser } from './tokens.js';

const { students, guardianships, classes, classSubjects, users } = schema;

/** Établissement sur lequel agit un membre du personnel. Le super-admin le choisit via ?schoolId ou l'en-tête X-School-Id. */
export function schoolScope(req: Request): string {
  const u = req.user!;
  if (u.role === 'SUPER_ADMIN') {
    const s = (req.headers['x-school-id'] as string) || (req.query.schoolId as string);
    if (!s) throw badRequest('Précisez l’établissement (en-tête X-School-Id)');
    return s;
  }
  if (!u.schoolId) throw forbidden();
  return u.schoolId;
}

export function assertSameSchool(u: AuthUser, schoolId: string) {
  if (u.role === 'SUPER_ADMIN') return;
  if (u.schoolId !== schoolId) throw forbidden();
}

export async function parentChildIds(parentId: string): Promise<string[]> {
  const rows = await db.select({ id: guardianships.studentId }).from(guardianships)
    .where(and(eq(guardianships.parentId, parentId), eq(guardianships.isActive, true)));
  return rows.map((r) => r.id);
}

export async function teacherClassIds(teacherId: string): Promise<string[]> {
  const a = await db.selectDistinct({ id: classSubjects.classId }).from(classSubjects).where(eq(classSubjects.teacherId, teacherId));
  const b = await db.select({ id: classes.id }).from(classes).where(eq(classes.mainTeacherId, teacherId));
  return [...new Set([...a, ...b].map((r) => r.id))];
}

/** Identifiants des tuteurs actifs des élèves donnés. */
export async function guardiansOf(studentIds: string[]) {
  if (!studentIds.length) return [];
  return db.select({ studentId: guardianships.studentId, parentId: guardianships.parentId }).from(guardianships)
    .where(and(inArray(guardianships.studentId, studentIds), eq(guardianships.isActive, true)));
}

export async function assertStudentAccess(u: AuthUser, studentId: string) {
  const [st] = await db.select().from(students).where(eq(students.id, studentId));
  if (!st) throw notFound('Élève introuvable');
  switch (u.role) {
    case 'SUPER_ADMIN':
      return st;
    case 'SCHOOL_ADMIN':
      assertSameSchool(u, st.schoolId);
      return st;
    case 'TEACHER': {
      assertSameSchool(u, st.schoolId);
      if (!st.classId || !(await teacherClassIds(u.id)).includes(st.classId)) throw forbidden('Cet élève n’est pas dans vos classes');
      return st;
    }
    case 'PARENT': {
      const [g] = await db.select().from(guardianships).where(and(
        eq(guardianships.parentId, u.id), eq(guardianships.studentId, studentId), eq(guardianships.isActive, true)));
      if (!g) throw forbidden('Cet élève n’est pas rattaché à votre compte');
      return st;
    }
    case 'STUDENT': {
      // Un compte élève n'accède qu'à sa propre fiche
      if ((await studentIdOf(u.id)) !== st.id) throw forbidden();
      return st;
    }
  }
  throw forbidden();
}

/** Élève rattaché à un compte STUDENT (null pour les autres profils). */
export async function studentIdOf(userId: string): Promise<string | null> {
  const [r] = await db.select({ studentId: users.studentId }).from(users).where(eq(users.id, userId));
  return r?.studentId ?? null;
}

export async function assertClassAccess(u: AuthUser, classId: string) {
  const [cls] = await db.select().from(classes).where(eq(classes.id, classId));
  if (!cls) throw notFound('Classe introuvable');
  if (u.role === 'STUDENT') {
    // Un élève n'accède qu'à sa propre classe
    const sid = await studentIdOf(u.id);
    const [st] = sid ? await db.select({ classId: students.classId }).from(students).where(eq(students.id, sid)) : [];
    if (!st || st.classId !== classId) throw forbidden();
    return cls;
  }
  if (u.role === 'PARENT') {
    const kids = await parentChildIds(u.id);
    if (!kids.length) throw forbidden();
    const [k] = await db.select({ id: students.id }).from(students)
      .where(and(inArray(students.id, kids), eq(students.classId, classId)));
    if (!k) throw forbidden();
    return cls;
  }
  assertSameSchool(u, cls.schoolId);
  if (u.role === 'TEACHER' && !(await teacherClassIds(u.id)).includes(classId)) throw forbidden('Vous n’enseignez pas dans cette classe');
  return cls;
}

/** Accès en écriture à une matière d'une classe (enseignant affecté ou administration). */
export async function assertClassSubjectWrite(u: AuthUser, classSubjectId: string) {
  const [row] = await db.select({ cs: classSubjects, cls: classes }).from(classSubjects)
    .innerJoin(classes, eq(classes.id, classSubjects.classId)).where(eq(classSubjects.id, classSubjectId));
  if (!row) throw notFound('Matière de classe introuvable');
  if (u.role === 'PARENT' || u.role === 'STUDENT') throw forbidden();
  assertSameSchool(u, row.cls.schoolId);
  if (u.role === 'TEACHER' && row.cs.teacherId !== u.id) throw forbidden('Vous n’êtes pas l’enseignant de cette matière');
  return row;
}

/** Classes visibles par l'utilisateur (pour filtrer les listes). */
export async function visibleClassIds(u: AuthUser): Promise<string[] | 'ALL'> {
  if (u.role === 'SUPER_ADMIN' || u.role === 'SCHOOL_ADMIN') return 'ALL';
  if (u.role === 'TEACHER') return teacherClassIds(u.id);
  const kids = await parentChildIds(u.id);
  if (!kids.length) return [];
  const rows = await db.select({ c: students.classId }).from(students).where(inArray(students.id, kids));
  return rows.map((r) => r.c).filter((c): c is string => !!c);
}

