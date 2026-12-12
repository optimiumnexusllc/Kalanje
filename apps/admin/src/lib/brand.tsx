import { createContext, useContext, useEffect, useMemo, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { activeSchoolId, getSession } from './api';
import { useAuth } from './auth';
import { applyTheme, DEFAULT_THEME, type Theme } from './theme';

const BASE = (import.meta.env.VITE_API_URL as string | undefined) ?? '/api';
const CACHE = 'kalanje.admin.theme';
const cached = (): Theme | null => { try { const s = localStorage.getItem(CACHE); return s ? JSON.parse(s) : null; } catch { return null; } };

const Ctx = createContext<Theme>(DEFAULT_THEME);
/** Marque effective (identité, couleurs, logos) : à utiliser à la place de tout « Kalanjɛ » écrit en dur. */
export const useBrand = () => useContext(Ctx);
export const themeQueryKey = ['theme'];

/**
 * Charge et applique le thème : celui du domaine avant connexion, puis celui de l'établissement de l'utilisateur
 * (ou de l'établissement choisi par le super-administrateur). Le dernier thème est mis en cache pour éviter
 * un « flash » de couleurs au chargement, y compris hors connexion.
 */
export function BrandProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const school = user ? activeSchoolId() ?? (getSession()?.user.role === 'SUPER_ADMIN' ? null : user.schoolId) : null;
  const q = useQuery({
    queryKey: [...themeQueryKey, school ?? `host:${location.host}`],
    queryFn: async () => {
      const r = await fetch(`${BASE}/public/theme?${school ? `school=${school}` : `host=${encodeURIComponent(location.host)}`}`, { cache: 'no-cache' });
      if (!r.ok) throw new Error('thème');
      return (await r.json()) as Theme;
    },
    staleTime: 300_000, retry: 1, placeholderData: (prev) => prev ?? cached() ?? undefined,
  });
  const theme = useMemo(() => ({ ...DEFAULT_THEME, ...(q.data ?? {}) }), [q.data]);
  useEffect(() => {
    applyTheme(theme, `${theme.identity.productName} — Console ${user?.role === 'TEACHER' ? 'enseignant' : 'd’administration'}`);
    if (q.data) try { localStorage.setItem(CACHE, JSON.stringify(q.data)); } catch { /* stockage indisponible */ }
  }, [theme, q.data, user?.role]);
  return <Ctx.Provider value={theme}>{children}</Ctx.Provider>;
}

/** Logo de la marque, ou monogramme généré à partir du nom. */
export function BrandMark({ className = 'size-9', onDark = false }: { className?: string; onDark?: boolean }) {
  const t = useBrand();
  const src = (onDark ? t.assets.logoOnDark ?? t.assets.logo : t.assets.logo) ?? (t.identity.productName === 'Kalanjɛ' ? '/logo.svg' : null);
  if (src) return <img src={src} alt="" className={`${className} object-contain`} />;
  const initials = t.identity.shortName.replace(/[^\p{L}\p{N} ]/gu, '').split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase();
  return <div className={`${className} grid place-items-center rounded-xl bg-accent font-bold text-on-accent`} aria-hidden>{initials}</div>;
}
