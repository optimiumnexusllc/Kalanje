import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useQuery } from '@tanstack/react-query';
import { cachedGet } from './api';
import { useAuth } from './auth';
import type { Child } from './types';

interface Ctx { children: Child[]; current: Child | null; index: number; select: (id: string) => void; isLoading: boolean }
const C = createContext<Ctx>(null as never);
export const useChildren = () => useContext(C);

export function ChildrenProvider({ children: node }: { children: ReactNode }) {
  const { user } = useAuth();
  const { data, isLoading } = useQuery({ queryKey: ['children', user?.id], queryFn: () => cachedGet<Child[]>('/parent/children'), enabled: !!user && !user.mustChangePassword });
  const [id, setId] = useState<string | null>(null);
  useEffect(() => { AsyncStorage.getItem('selectedChild').then(setId); }, []);
  const list = data ?? [];
  const index = Math.max(0, list.findIndex((c) => c.id === id));
  const current = list[index] ?? null;
  const select = (v: string) => { setId(v); AsyncStorage.setItem('selectedChild', v).catch(() => undefined); };
  return <C.Provider value={{ children: list, current, index, select, isLoading }}>{node}</C.Provider>;
}
