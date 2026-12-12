import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { cachedGet } from './api';
import type { Child } from './types';
import { useBrandSchool } from './brand';

interface Ctx { children: Child[]; current: Child | null; select: (id: string) => void; isLoading: boolean }
const C = createContext<Ctx>(null as never);
export const useChildren = () => useContext(C);
const KEY = 'kalanje.parent.child';

/** Enfant sélectionné : partagé par toutes les rubriques, mémorisé entre les visites. */
export function ChildrenProvider({ children: node }: { children: ReactNode }) {
  const { data, isLoading } = useQuery({ queryKey: ['children'], queryFn: () => cachedGet<Child[]>('/parent/children') });
  const [id, setId] = useState<string | null>(() => { try { return localStorage.getItem(KEY); } catch { return null; } });
  const list = data ?? [];
  const current = list.find((c) => c.id === id) ?? list[0] ?? null;
  useEffect(() => { if (current && current.id !== id) setId(current.id); }, [current, id]);
  // La marque suit l'établissement de l'enfant consulté (sauf si le domaine impose déjà une école)
  const setBrandSchool = useBrandSchool();
  useEffect(() => { setBrandSchool(current?.school.id ?? null); }, [current?.school.id, setBrandSchool]);
  const select = (v: string) => { setId(v); try { localStorage.setItem(KEY, v); } catch { /* ignore */ } };
  return <C.Provider value={{ children: list, current, select, isLoading }}>{node}</C.Provider>;
}
