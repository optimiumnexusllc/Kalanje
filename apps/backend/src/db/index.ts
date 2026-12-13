import { AsyncLocalStorage } from 'node:async_hooks';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { sql, TransactionRollbackError } from 'drizzle-orm';
import pg from 'pg';
import { config } from '../config.js';
import * as schema from './schema.js';

export type DB = NodePgDatabase<typeof schema>;
const pgOptions = `-c app.node_id=${config.nodeId.replace(/[^\w-]/g, '')}`;

/** Rôle applicatif restreint : chaque requête utilisateur s'exécute ici, dans une transaction portant son contexte (RLS). */
export const appPool = new pg.Pool({ connectionString: config.databaseUrl, max: 30, options: pgOptions, statement_timeout: 30_000 } as pg.PoolConfig);
/** Rôle propriétaire : migrations, synchronisation, envoi des notifications, amorçage. */
export const adminPool = new pg.Pool({ connectionString: config.databaseAdminUrl, max: 8, options: pgOptions } as pg.PoolConfig);
export const pool = appPool;

const appDb = drizzle(appPool, { schema });
export const adminDb = drizzle(adminPool, { schema });

const ctx = new AsyncLocalStorage<DB>();

/**
 * `db` résout dynamiquement la transaction de la requête en cours (contexte utilisateur posé par SET LOCAL).
 * Hors requête, il s'appuie sur le rôle restreint sans contexte : la RLS refuse alors l'accès aux données des établissements.
 */
export const db: DB = new Proxy(appDb, {
  get(_target, prop) {
    const target = ctx.getStore() ?? appDb;
    const v = Reflect.get(target, prop);
    return typeof v === 'function' ? v.bind(target) : v;
  },
});

export interface DbContext { userId: string; role: string; tenantIds: string[] }

/**
 * Ouvre une transaction sur le rôle restreint, y pose le contexte de sécurité (SET LOCAL) et exécute `fn` dedans.
 * Les appels imbriqués à `db.transaction()` deviennent des SAVEPOINT : le contexte reste actif jusqu'au bout.
 * La transaction reste ouverte jusqu'à l'appel de `finish(ok)` (validation ou annulation).
 */
/**
 * finish(ok) : valide (ok) ou annule la transaction ; renvoie true seulement si la validation a réellement abouti.
 */
export function withContext(c: DbContext, fn: (finish: (ok: boolean) => Promise<boolean>) => void): Promise<void> {
  return new Promise<void>((resolveSetup, rejectSetup) => {
    let started = false;
    appPool.connect().then((client) => {
      const cdb = drizzle(client, { schema });
      let settle!: (ok: boolean) => void;
      const decided = new Promise<boolean>((r) => { settle = r; });
      let done: Promise<void> = Promise.resolve();
      let committed = false;
      const finish = async (ok: boolean) => { settle(ok); await done; return ok && committed; };
      done = cdb.transaction(async (tx) => {
        await tx.execute(sql`SELECT set_config('app.user_id', ${c.userId}, true), set_config('app.role', ${c.role}, true), set_config('app.tenant_ids', ${c.tenantIds.join(',')}, true)`);
        started = true;
        ctx.run(tx as unknown as DB, () => fn(finish));
        resolveSetup();
        if (!(await decided)) tx.rollback();
      }).then(() => { committed = true; }).catch((e) => {
        if (!started) rejectSetup(e);
        else if (!(e instanceof TransactionRollbackError)) console.error('[db] transaction', e);
      }).finally(() => client.release());
    }, rejectSetup);
  });
}

export { schema };
