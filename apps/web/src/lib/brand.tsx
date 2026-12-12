import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { applyTheme, DEFAULT_THEME, type Theme } from './theme';

const BASE = (import.meta.env.VITE_API_URL as string | undefined) ?? '/api';
const CACHE = 'kalanje.parent.theme';
const cached = (): Theme | null => { try { const s = localStorage.getItem(CACHE); return s ? JSON.parse(s) : null; } catch { return null; } };

/** Établissement imposé par l'adresse : ?ecole=slug (mémorisé pour la session), sinon le nom d'hôte. */
const FORCED = (() => {
  try {
    const q = new URLSearchParams(location.search).get('ecole');
    if (q && /^[a-z0-9-]{3,40}$/.test(q)) sessionStorage.setItem('kalanje.ecole', q);
    return sessionStorage.getItem('kalanje.ecole');
  } catch { return null; }
})();

type Ctx = { theme: Theme; setSchool: (id: string | null) => void };
const C = createContext<Ctx>({ theme: DEFAULT_THEME, setSchool: () => undefined });
export const useBrand = () => useContext(C).theme;
export const useBrandSchool = () => useContext(C).setSchool;

/**
 * Thème de l'espace parents. Priorité : domaine personnalisé ou sous-domaine d'un établissement (l'école impose
 * sa marque), puis l'établissement de l'enfant consulté, puis la marque de la plateforme.
 */
export function BrandProvider({ children }: { children: ReactNode }) {
  const [childSchool, setSchool] = useState<string | null>(null);
  const fetchTheme = async (qs: string) => {
    const r = await fetch(`${BASE}/public/theme?${qs}`, { cache: 'no-cache' });
    if (!r.ok) throw new Error('thème');
    return (await r.json()) as Theme;
  };
  const host = useQuery({ queryKey: ['theme', 'host', FORCED ?? location.host], queryFn: () => fetchTheme(FORCED ? `school=${FORCED}` : `host=${encodeURIComponent(location.host)}`), staleTime: 300_000, placeholderData: (p) => p ?? cached() ?? undefined });
  const locked = !!host.data?.school;
  const child = useQuery({ queryKey: ['theme', 'school', childSchool], queryFn: () => fetchTheme(`school=${childSchool}`), enabled: !!childSchool && !locked, staleTime: 300_000, placeholderData: (p) => p });
  const data = (!locked && childSchool && child.data) || host.data;
  const theme = useMemo(() => ({ ...DEFAULT_THEME, ...(data ?? {}) }), [data]);
  useEffect(() => {
    applyTheme(theme, `${theme.identity.productName} — Espace parents`);
    const link = document.querySelector<HTMLLinkElement>('link[rel="manifest"]');
    if (link) link.href = `${BASE}/public/manifest.webmanifest?${theme.school ? `school=${theme.school.id}` : `host=${encodeURIComponent(location.host)}`}`;
    if (data) try { localStorage.setItem(CACHE, JSON.stringify(data)); } catch { /* stockage indisponible */ }
  }, [theme, data]);
  return <C.Provider value={{ theme, setSchool }}>{children}</C.Provider>;
}

export function BrandMark({ className = 'size-8', onDark = true }: { className?: string; onDark?: boolean }) {
  const t = useBrand();
  const src = (onDark ? t.assets.logoOnDark ?? t.assets.logo : t.assets.logo) ?? (t.identity.productName === 'Kalanjɛ' ? '/logo.svg' : null);
  if (src) return <img src={src} alt="" className={`${className} object-contain`} />;
  return <div className={`${className} grid place-items-center rounded-xl bg-accent text-xs font-bold text-on-accent`} aria-hidden>{t.identity.shortName.slice(0, 2).toUpperCase()}</div>;
}
