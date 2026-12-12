import { useQuery } from '@tanstack/react-query';
import { activeSchoolId, api, qs } from './api';
import type { ClassRow, School, Subject, Teaching, UserRow, Year } from './types';

/** Clé de cache préfixée par l'établissement actif (utile au super-admin qui change d'école). */
export const k = (...parts: unknown[]) => [activeSchoolId(), ...parts];

/** Établissement actif (paramètres, libellés, barème, modules). */
export const useSchool = (enabled = true) => useQuery({ queryKey: ['school-current', activeSchoolId()], queryFn: () => api.get<School>('/schools/current'), enabled: enabled && !!activeSchoolId(), staleTime: 300_000 });

export const useYears = () => useQuery({ queryKey: k('years'), queryFn: () => api.get<Year[]>('/years') });
export function useCurrentYear() {
  const q = useYears();
  return { ...q, year: q.data?.find((y) => y.isCurrent) ?? q.data?.[0] ?? null };
}
export const useClasses = (yearId?: string) => useQuery({ queryKey: k('classes', yearId), queryFn: () => api.get<ClassRow[]>(`/classes${qs({ yearId })}`) });
export const useSubjects = () => useQuery({ queryKey: k('subjects'), queryFn: () => api.get<Subject[]>('/subjects') });
export const useTeaching = () => useQuery({ queryKey: k('teaching'), queryFn: () => api.get<Teaching[]>('/teaching') });
export const useTeachers = (enabled = true) => useQuery({ queryKey: k('users', 'TEACHER'), queryFn: () => api.get<UserRow[]>('/users?role=TEACHER'), enabled });

/** Période en cours de l'année. */
export function currentPeriodOf(year: Year | null) {
  if (!year) return null;
  const t = new Date().toISOString().slice(0, 10);
  return year.periods.find((p) => p.startDate <= t && t <= p.endDate) ?? [...year.periods].reverse().find((p) => p.startDate <= t) ?? year.periods[0] ?? null;
}
