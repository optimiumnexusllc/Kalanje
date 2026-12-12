import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { api, clearCache, getSession, loadSession, onSessionChange, setSession, type SessionUser } from './api';

interface Ctx { user: SessionUser | null; ready: boolean; login: (i: string, p: string) => Promise<string | null>; verifyMfa: (t: string, code: string) => Promise<void>; logout: () => Promise<void>; refreshUser: () => Promise<void> }
const C = createContext<Ctx>(null as never);
export const useAuth = () => useContext(C);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    loadSession().then((s) => { setUser(s?.user ?? null); setReady(true); });
    return onSessionChange(() => setUser(getSession()?.user ?? null));
  }, []);
  const login = async (identifier: string, password: string) => {
    const r = await api.post<{ accessToken: string; refreshToken: string; user: SessionUser; mfaRequired?: boolean; mfaToken?: string }>('/auth/login', { identifier, password });
    if (r.mfaRequired && r.mfaToken) return r.mfaToken;
    if (r.user.role !== 'PARENT') throw new Error('Cette application est réservée aux parents.');
    await setSession(r);
    return null;
  };
  const verifyMfa = async (mfaToken: string, code: string) => {
    const r = await api.post<{ accessToken: string; refreshToken: string; user: SessionUser }>('/auth/mfa/verify', { mfaToken, code });
    if (r.user.role !== 'PARENT') throw new Error('Cette application est réservée aux parents.');
    await setSession(r);
  };
  const logout = async () => {
    const s = getSession();
    if (s) await api.patch('/auth/me/preferences', { pushToken: null }).catch(() => undefined);
    if (s) api.post('/auth/logout', { refreshToken: s.refreshToken }).catch(() => undefined);
    await clearCache();
    await setSession(null);
  };
  const refreshUser = async () => {
    const u = await api.get<SessionUser>('/auth/me');
    const s = getSession(); if (s) await setSession({ ...s, user: u });
  };
  return <C.Provider value={{ user, ready, login, verifyMfa, logout, refreshUser }}>{children}</C.Provider>;
}
