import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { api, clearCache, getSession, onSessionChange, setSession, type SessionUser } from './api';

type LoginResult = { user: SessionUser } | { mfaToken: string };
interface AuthCtx { user: SessionUser | null; login: (identifier: string, password: string) => Promise<LoginResult>; verifyMfa: (t: string, code: string) => Promise<SessionUser>; logout: () => void; refreshUser: () => Promise<void> }
const Ctx = createContext<AuthCtx>(null as never);
export const useAuth = () => useContext(Ctx);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<SessionUser | null>(getSession()?.user ?? null);
  useEffect(() => onSessionChange(() => setUser(getSession()?.user ?? null)), []);
  const accept = (r: { accessToken: string; refreshToken: string; user: SessionUser }) => {
    if (r.user.role !== 'PARENT' && r.user.role !== 'STUDENT') throw new Error('Cet espace est réservé aux familles et aux élèves. Le personnel utilise la console d’administration.');
    setSession(r);
    return r.user;
  };
  const login = async (identifier: string, password: string): Promise<LoginResult> => {
    const r = await api.post<{ accessToken: string; refreshToken: string; user: SessionUser; mfaRequired?: boolean; mfaToken?: string }>('/auth/login', { identifier, password });
    return r.mfaRequired && r.mfaToken ? { mfaToken: r.mfaToken } : { user: accept(r) };
  };
  const verifyMfa = async (t: string, code: string) => accept(await api.post('/auth/mfa/verify', { mfaToken: t, code }));
  const logout = () => {
    const s = getSession();
    if (s) api.post('/auth/logout', { refreshToken: s.refreshToken }).catch(() => undefined);
    clearCache();
    setSession(null);
  };
  const refreshUser = async () => {
    const u = await api.get<SessionUser>('/auth/me');
    const s = getSession();
    if (s) setSession({ ...s, user: u });
  };
  return <Ctx.Provider value={{ user, login, verifyMfa, logout, refreshUser }}>{children}</Ctx.Provider>;
}
