import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import { adminPool } from '../db/index.js';
import { applyChanges, collectLocal, getState, setState, type Change } from './sync.js';
import { syncSenderRequests } from './smsSenders.js';

import { log } from './logger.js';

/** Chemin de stockage sûr : « AAAA-MM/uuid.ext », jamais de remontée d'arborescence. */
export const SAFE_STORAGE = /^\d{4}-\d{2}\/[0-9a-f-]{36}\.[a-z0-9]{1,5}$/;
export const storagePath = (key: string) => {
  if (!SAFE_STORAGE.test(key)) throw new Error('Chemin de fichier invalide');
  return path.resolve(config.uploadDir, key);
};

// ─── Envoi des notifications : moteur d'acheminement multicanal (lib/channels) ───
export { dispatchNotifications } from './channels/dispatch.js';
import { dispatchNotifications, pollTelegram, relayOffline } from './channels/dispatch.js';

// ─── Synchronisation de l'instance locale avec le serveur central ───
async function central<T>(p: string, init: RequestInit = {}): Promise<T> {
  const r = await fetch(`${config.centralUrl}/api/sync${p}`, {
    ...init, signal: AbortSignal.timeout(60_000),
    headers: { Authorization: `Bearer ${config.syncToken}`, 'X-Node-Id': config.nodeId, ...(init.body && typeof init.body === 'string' ? { 'Content-Type': 'application/json' } : {}), ...init.headers },
  });
  if (!r.ok) throw new Error(`Central ${p} → HTTP ${r.status} ${(await r.text()).slice(0, 200)}`);
  return (p.startsWith('/files/') ? r : await r.json()) as T;
}

async function fileKey(id: string) {
  const r = await adminPool.query('SELECT storage_path FROM files WHERE id = $1', [id]);
  return r.rows[0]?.storage_path as string | undefined;
}

let running = false;
export async function syncCycle() {
  if (running) return { skipped: true };
  running = true;
  const stats = { pushed: 0, pulled: 0, conflicts: 0, files: 0 };
  try {
    // 1. Envoi des changements locaux
    let after = Number(await getState(adminPool, 'push_cursor'));
    for (;;) {
      const changes = await collectLocal(adminPool, config.nodeId, after, 500);
      if (!changes.length) break;
      const r = await central<{ applied: number; conflicts: number; needFiles: string[] }>('/push', { method: 'POST', body: JSON.stringify({ changes }) });
      for (const id of r.needFiles) {
        const key = await fileKey(id);
        if (key && fs.existsSync(storagePath(key))) {
          await central(`/files/${id}`, { method: 'PUT', body: fs.readFileSync(storagePath(key)), headers: { 'Content-Type': 'application/octet-stream' } });
          stats.files++;
        }
      }
      stats.pushed += changes.length;
      after = changes[changes.length - 1].seq;
      await setState(adminPool, 'push_cursor', String(after));
      if (changes.length < 500) break;
    }
    // 2. Réception des changements du central
    let cursor = Number(await getState(adminPool, 'pull_cursor'));
    for (;;) {
      const r = await central<{ changes: Change[]; cursor: number; hasMore: boolean }>(`/pull?after=${cursor}`);
      const a = await applyChanges(adminPool, r.changes);
      stats.pulled += a.applied; stats.conflicts += a.conflicts;
      for (const c of r.changes.filter((x) => x.tableName === 'files' && x.op === 'U' && x.row)) {
        const key = String(c.row!.storage_path);
        if (!SAFE_STORAGE.test(key) || fs.existsSync(storagePath(key))) continue;
        const res = await central<Response>(`/files/${c.pk}`);
        fs.mkdirSync(path.dirname(storagePath(key)), { recursive: true });
        fs.writeFileSync(storagePath(key), Buffer.from(await res.arrayBuffer()));
        stats.files++;
      }
      cursor = r.cursor;
      await setState(adminPool, 'pull_cursor', String(cursor));
      if (!r.hasMore) break;
    }
    await setState(adminPool, 'last_success_at', new Date().toISOString());
    await setState(adminPool, 'last_error', '');
    if (stats.pushed || stats.pulled) log('info', 'synchronisation', stats);
    return stats;
  } catch (e) {
    await setState(adminPool, 'last_error', (e as Error).message.slice(0, 300)).catch(() => undefined);
    await setState(adminPool, 'last_attempt_at', new Date().toISOString()).catch(() => undefined);
    throw e;
  } finally {
    running = false;
  }
}

export function startWorkers() {
  if (!config.workersEnabled) return;
  if (config.dispatchNotifications) {
    setInterval(() => dispatchNotifications().catch((e) => log('error', 'dispatcher', { error: String(e) })), 15_000).unref();
  }
  if (config.nodeRole === 'central') {
    // Noms d'expéditeur SMS : soumission au fournisseur et relevé des décisions
    const senders = () => syncSenderRequests().then((r) => (r.submitted || r.decided) && log('info', 'expéditeurs SMS', r)).catch((e) => log('warn', 'expéditeurs SMS', { error: String(e) }));
    setTimeout(senders, 20_000).unref();
    setInterval(senders, 15 * 60_000).unref();
    // Paiements en ligne : rattrapage des notifications perdues et clôture des demandes expirées
    const pay = () => import('./payments/service.js').then((m) => m.reconcilePending())
      .then((r) => r.done && log('info', 'paiements en ligne rapprochés', r)).catch((e) => log('warn', 'paiements en ligne', { error: String(e) }));
    setInterval(pay, 2 * 60_000).unref();
    // Telegram : liaison des comptes parents (/start <code>)
    setInterval(() => pollTelegram().then((r) => r.linked && log('info', 'telegram : comptes reliés', r)).catch(() => undefined), 20_000).unref();
  }
  if (config.nodeRole === 'edge') {
    const tick = () => syncCycle().catch((e) => log('warn', 'synchronisation impossible (hors connexion ?)', { error: String((e as Error).message) }));
    setTimeout(tick, 3_000).unref();
    setInterval(tick, config.syncIntervalSec * 1000).unref();
    // Coupure d'Internet : relais des notifications urgentes par le modem GSM / téléphone Android local
    setInterval(() => relayOffline().then((r) => r.relayed && log('info', 'notifications relayées hors connexion', r)).catch((e) => log('warn', 'relais hors connexion', { error: String(e) })), 30_000).unref();
  }
  log('info', 'workers démarrés', { role: config.nodeRole, dispatch: config.dispatchNotifications });
}
