import * as SecureStore from 'expo-secure-store';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import Constants from 'expo-constants';

/** Adresse de l'API : app.json → extra.apiUrl (10.0.2.2 = machine hôte depuis l'émulateur Android). */
export const BASE: string = (Constants.expoConfig?.extra?.apiUrl as string) ?? 'http://10.0.2.2:4000/api';
const KEY = 'kalanje_session';

export interface SessionUser {
  id: string; role: string; firstName: string; lastName: string; phone: string | null; email: string | null;
  mustChangePassword: boolean; notifyPrefs?: { push: boolean; sms: boolean; email: boolean };
}
export interface Session { accessToken: string; refreshToken: string; user: SessionUser }

let session: Session | null = null;
const listeners = new Set<() => void>();
export const onSessionChange = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
export const getSession = () => session;
export async function loadSession() {
  try { const s = await SecureStore.getItemAsync(KEY); session = s ? JSON.parse(s) : null; } catch { session = null; }
  return session;
}
export async function setSession(s: Session | null) {
  session = s;
  // Jetons stockés dans le trousseau chiffré du téléphone
  if (s) await SecureStore.setItemAsync(KEY, JSON.stringify(s)); else await SecureStore.deleteItemAsync(KEY);
  listeners.forEach((l) => l());
}

export class ApiError extends Error { constructor(public status: number, message: string) { super(message); } }

let refreshing: Promise<boolean> | null = null;
async function refresh() {
  if (!session) return false;
  refreshing ??= fetch(`${BASE}/auth/refresh`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ refreshToken: session.refreshToken }) })
    .then(async (r) => { if (!r.ok) return false; const t = await r.json(); if (session) await setSession({ ...session, ...t }); return true; })
    .catch(() => false).finally(() => setTimeout(() => (refreshing = null), 0));
  return refreshing;
}

const authHeaders = (): Record<string, string> => (session ? { Authorization: `Bearer ${session.accessToken}` } : {});

export async function request<T>(method: string, path: string, body?: unknown, retry = true): Promise<T> {
  const isForm = typeof FormData !== 'undefined' && body instanceof FormData;
  const res = await fetch(`${BASE}${path}`, {
    method, headers: { ...authHeaders(), ...(body !== undefined && !isForm ? { 'Content-Type': 'application/json' } : {}) },
    body: isForm ? (body as FormData) : body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (res.status === 401 && retry && session && !path.startsWith('/auth/login')) {
    if (await refresh()) return request<T>(method, path, body, false);
    await setSession(null);
  }
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data.error ?? `Erreur ${res.status}`);
  return data as T;
}

export const api = {
  get: <T>(p: string) => request<T>('GET', p),
  post: <T>(p: string, b?: unknown) => request<T>('POST', p, b ?? {}),
  patch: <T>(p: string, b?: unknown) => request<T>('PATCH', p, b),
};

// ─── Hors connexion : dernière réponse conservée pour chaque écran ───
export let isOffline = false;
const offlineListeners = new Set<(v: boolean) => void>();
export const onOffline = (fn: (v: boolean) => void) => { offlineListeners.add(fn); return () => { offlineListeners.delete(fn); }; };
const setOffline = (v: boolean) => { if (v !== isOffline) { isOffline = v; offlineListeners.forEach((l) => l(v)); } };

const APP_VERSION = Constants.expoConfig?.version ?? '0';

export async function cachedGet<T>(path: string): Promise<T> {
  // Version de l'application dans la clé : après une mise à jour, aucune donnée au format d'une ancienne version n'est relue.
  const key = `cache:${APP_VERSION}:${session?.user.id}:${path}`;
  try {
    const data = await request<T>('GET', path);
    setOffline(false);
    AsyncStorage.setItem(key, JSON.stringify(data)).catch(() => undefined);
    return data;
  } catch (e) {
    if (e instanceof ApiError) throw e;
    const raw = await AsyncStorage.getItem(key);
    if (!raw) throw new ApiError(0, 'Pas de connexion Internet et aucune donnée enregistrée sur le téléphone.');
    setOffline(true);
    try {
      // Données écrites par cette même version de l'application (clé versionnée) : la forme est celle de la réponse du serveur.
      return JSON.parse(raw) as T;
    } catch {
      AsyncStorage.removeItem(key).catch(() => undefined);
      throw new ApiError(0, 'Pas de connexion Internet et les données enregistrées sont illisibles.');
    }
  }
}
export async function clearCache() {
  const keys = (await AsyncStorage.getAllKeys()).filter((k) => k.startsWith('cache:'));
  await AsyncStorage.multiRemove(keys);
}

/** Télécharge un PDF/pièce jointe protégé puis ouvre le menu de partage (lecture, WhatsApp, impression…). */
export async function openFile(path: string, filename: string) {
  const target = `${FileSystem.cacheDirectory}${filename.replace(/[^\w.-]+/g, '_')}`;
  let r = await FileSystem.downloadAsync(`${BASE}${path}`, target, { headers: authHeaders() });
  if (r.status === 401 && (await refresh())) r = await FileSystem.downloadAsync(`${BASE}${path}`, target, { headers: authHeaders() });
  if (r.status !== 200) throw new ApiError(r.status, 'Téléchargement impossible');
  if (await Sharing.isAvailableAsync()) await Sharing.shareAsync(r.uri, { mimeType: r.headers['Content-Type'] ?? r.headers['content-type'] });
  return r.uri;
}
