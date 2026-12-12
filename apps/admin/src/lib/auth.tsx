import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { api, getSession, onSessionChange, setSession, type SessionUser } from './api';

type LoginResult = { user: SessionUser } | { mfaToken: string };
interface AuthCtx { user: SessionUser | null; login: (identifier: string, password: string) => Promise<LoginResult>; verifyMfa: (mfaToken: string, code: string) => Promise<SessionUser>; logout: () => void; refreshUser: () => Promise<void> }
const Ctx = createContext<AuthCtx>(null as never);
export const useAuth = () => useContext(Ctx);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<SessionUser | null>(getSession()?.user ?? null);
  useEffect(() => onSessionChange(() => setUser(getSession()?.user ?? null)), []);
  const accept = (r: { accessToken: string; refreshToken: string; user: SessionUser }) => {
    if (r.user.role === 'PARENT') throw new Error('Cette console est réservée au personnel. Les parents utilisent le portail parents ou l’application mobile.');
    setSession({ ...r, schoolId: r.user.schoolId });
    return r.user;
  };
  const login = async (identifier: string, password: string): Promise<LoginResult> => {
    const r = await api.post<{ accessToken: string; refreshToken: string; user: SessionUser; mfaRequired?: boolean; mfaToken?: string }>('/auth/login', { identifier, password });
    if (r.mfaRequired && r.mfaToken) return { mfaToken: r.mfaToken };
    return { user: accept(r) };
  };
  const verifyMfa = async (mfaToken: string, code: string) => accept(await api.post('/auth/mfa/verify', { mfaToken, code }));
  const logout = () => {
    const s = getSession();
    if (s) api.post('/auth/logout', { refreshToken: s.refreshToken }).catch(() => undefined);
    setSession(null);
  };
  const refreshUser = async () => {
    const u = await api.get<SessionUser>('/auth/me');
    const s = getSession();
    if (s) setSession({ ...s, user: u });
  };
  return <Ctx.Provider value={{ user, login, verifyMfa, logout, refreshUser }}>{children}</Ctx.Provider>;
}

export const isAdmin = (u: SessionUser | null) => u?.role === 'SCHOOL_ADMIN' || u?.role === 'SUPER_ADMIN';
