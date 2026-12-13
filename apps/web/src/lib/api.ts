/** Client HTTP de l'API Kalanje : jetons, rafraîchissement automatique, établissement actif. */
const BASE = (import.meta.env.VITE_API_URL as string | undefined) ?? '/api';
const KEY = 'kalanje.parent.session';

export interface SessionUser {
  id: string; role: 'SUPER_ADMIN' | 'SCHOOL_ADMIN' | 'TEACHER' | 'PARENT' | 'STUDENT'; firstName: string; lastName: string; username?: string | null; studentId?: string | null;
  email: string | null; phone: string | null; schoolId: string | null; school: { id: string; name: string } | null; mustChangePassword: boolean; notifyPrefs?: { push: boolean; sms: boolean; email: boolean };
}
interface Session { accessToken: string; refreshToken: string; user: SessionUser; schoolId?: string | null }

const store = {
  get(): Session | null { try { const s = localStorage.getItem(KEY); return s ? JSON.parse(s) : null; } catch { return null; } },
  set(s: Session | null) { try { s ? localStorage.setItem(KEY, JSON.stringify(s)) : localStorage.removeItem(KEY); } catch { /* stockage indisponible */ } },
};
let session: Session | null = store.get();
const listeners = new Set<() => void>();
export const onSessionChange = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
const emit = () => listeners.forEach((l) => l());

export const getSession = () => session;
export function setSession(s: Session | null) { session = s; store.set(s); emit(); }
export function setActiveSchool(id: string | null) { if (session) { session = { ...session, schoolId: id }; store.set(session); emit(); } }
export const activeSchoolId = () => session?.user.role === 'SUPER_ADMIN' ? session.schoolId ?? null : session?.user.schoolId ?? null;

export class ApiError extends Error {
  constructor(public status: number, message: string, public details?: { path: string; message: string }[]) { super(message); }
}

let refreshing: Promise<boolean> | null = null;
async function refresh(): Promise<boolean> {
  if (!session?.refreshToken) return false;
  refreshing ??= fetch(`${BASE}/auth/refresh`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ refreshToken: session.refreshToken }) })
    .then(async (r) => {
      if (!r.ok) return false;
      const t = await r.json();
      if (session) setSession({ ...session, ...t });
      return true;
    }).catch(() => false).finally(() => { setTimeout(() => (refreshing = null), 0); });
  return refreshing;
}

function headers(json = true): Record<string, string> {
  const h: Record<string, string> = {};
  if (json) h['Content-Type'] = 'application/json';
  if (session) h.Authorization = `Bearer ${session.accessToken}`;
  const sid = activeSchoolId();
  if (session?.user.role === 'SUPER_ADMIN' && sid) h['X-School-Id'] = sid;
  return h;
}

export async function request<T = unknown>(method: string, path: string, body?: unknown, retry = true): Promise<T> {
  const isForm = body instanceof FormData;
  const res = await fetch(`${BASE}${path}`, { method, headers: headers(!isForm && body !== undefined), body: isForm ? body : body !== undefined ? JSON.stringify(body) : undefined });
  if (res.status === 401 && retry && session && !path.startsWith('/auth/login')) {
    if (await refresh()) return request<T>(method, path, body, false);
    setSession(null);
  }
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data.error ?? `Erreur ${res.status}`, data.details);
  return data as T;
}

export const api = {
  get: <T = unknown>(p: string) => request<T>('GET', p),
  post: <T = unknown>(p: string, b?: unknown) => request<T>('POST', p, b ?? {}),
  put: <T = unknown>(p: string, b?: unknown) => request<T>('PUT', p, b),
  patch: <T = unknown>(p: string, b?: unknown) => request<T>('PATCH', p, b),
  del: <T = unknown>(p: string) => request<T>('DELETE', p),
};

/** Ouvre un fichier protégé (PDF, pièce jointe) dans un nouvel onglet. */
export async function openFile(path: string, download?: string) {
  let res = await fetch(`${BASE}${path}`, { headers: headers(false) });
  if (res.status === 401 && (await refresh())) res = await fetch(`${BASE}${path}`, { headers: headers(false) });
  if (!res.ok) throw new ApiError(res.status, (await res.json().catch(() => ({}))).error ?? 'Téléchargement impossible');
  const url = URL.createObjectURL(await res.blob());
  if (download) {
    const a = document.createElement('a'); a.href = url; a.download = download; a.click();
  } else window.open(url, '_blank');
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export const qs = (o: Record<string, string | number | boolean | undefined | null>) => {
  const p = new URLSearchParams();
  Object.entries(o).forEach(([k, v]) => v !== undefined && v !== null && v !== '' && p.set(k, String(v)));
  const s = p.toString();
  return s ? `?${s}` : '';
};

/** Récupère un fichier protégé sous forme d'URL locale (images, aperçus). */
export async function fetchBlobUrl(path: string) {
  let res = await fetch(`${BASE}${path}`, { headers: headers(false) });
  if (res.status === 401 && (await refresh())) res = await fetch(`${BASE}${path}`, { headers: headers(false) });
  if (!res.ok) throw new ApiError(res.status, 'Fichier indisponible');
  return URL.createObjectURL(await res.blob());
}

// ─── Mode hors connexion : dernière réponse conservée pour chaque lecture ───
const CACHE_PREFIX = 'kalanje.cache:';
export let offline = false;
export async function cachedGet<T>(path: string): Promise<T> {
  try {
    const data = await request<T>('GET', path);
    offline = false;
    try { localStorage.setItem(CACHE_PREFIX + path, JSON.stringify({ at: Date.now(), data })); } catch { /* quota */ }
    return data;
  } catch (e) {
    if (e instanceof ApiError) throw e;
    const raw = (() => { try { return localStorage.getItem(CACHE_PREFIX + path); } catch { return null; } })();
    if (!raw) throw new ApiError(0, 'Pas de connexion Internet et aucune donnée enregistrée.');
    offline = true;
    window.dispatchEvent(new Event('kalanje:offline'));
    return JSON.parse(raw).data as T;
  }
}
export function clearCache() {
  try { Object.keys(localStorage).filter((k) => k.startsWith(CACHE_PREFIX)).forEach((k) => localStorage.removeItem(k)); } catch { /* ignore */ }
}
