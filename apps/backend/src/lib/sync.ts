/**
 * Moteur de synchronisation hybride.
 *
 * Chaque écriture métier est capturée par un trigger PostgreSQL dans `sync_log` (table, clé, ligne complète,
 * horodatage, nœud d'origine). Les nœuds s'échangent ces changements :
 *   - instance locale → central : ses propres changements (push) ;
 *   - central → instance locale : les changements de son établissement venus d'ailleurs (pull).
 * Règle de résolution : la dernière écriture l'emporte, ligne par ligne (horodatage, puis identifiant de nœud).
 * Les changements impossibles à appliquer (contrainte d'unicité…) sont consignés dans `sync_conflicts`.
 * Les clés étant des UUID, deux nœuds ne peuvent jamais créer la même clé.
 */
import type pg from 'pg';

export const SYNC_TABLES = [
  'schools', 'users', 'academic_years', 'periods', 'classes', 'subjects', 'class_subjects', 'students', 'guardianships',
  'assessments', 'grades', 'report_comments', 'homework', 'resources', 'files', 'timetable_slots', 'attendance',
  'announcements', 'announcement_reads', 'conversations', 'messages', 'notifications', 'fee_items', 'payments', 'audit_logs',
  'brandings', 'brand_assets', 'custom_domains',
  'courses', 'course_lessons', 'quizzes', 'quiz_questions', 'quiz_attempts', 'lesson_progress', 'self_assessments',
] as const;
const ALLOWED = new Set<string>(SYNC_TABLES);

/** Colonnes propres à chaque nœud : jamais écrasées par un changement distant. */
const LOCAL_ONLY = ['last_login_at', 'failed_logins', 'locked_until', 'dispatched_at', 'updated_at'];
/** Colonnes régénérées localement. */
const SKIP_ON_INSERT: Record<string, string[]> = { audit_logs: ['seq'] };

export interface Change {
  seq: number; tableName: string; pk: string; op: 'U' | 'D'; schoolId: string | null;
  row: Record<string, unknown> | null; changedAt: string; origin: string;
}

const columnCache = new Map<string, string[]>();
async function columnsOf(client: pg.PoolClient, table: string) {
  if (!columnCache.has(table)) {
    const r = await client.query<{ column_name: string }>(
      "SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1 ORDER BY ordinal_position", [table]);
    columnCache.set(table, r.rows.map((x) => x.column_name));
  }
  return columnCache.get(table)!;
}
const q = (id: string) => `"${id.replace(/"/g, '""')}"`;

const toChange = (r: Record<string, unknown>): Change => ({
  seq: Number(r.seq), tableName: r.table_name as string, pk: r.pk as string, op: r.op as 'U' | 'D', schoolId: (r.school_id as string) ?? null,
  row: (r.row as Record<string, unknown>) ?? null, changedAt: new Date(r.changed_at as string).toISOString(), origin: r.origin as string,
});

/** Changements créés sur ce nœud, à envoyer au central. */
export async function collectLocal(pool: pg.Pool, nodeId: string, afterSeq: number, limit = 500) {
  const r = await pool.query('SELECT * FROM sync_log WHERE seq > $1 AND origin = $2 ORDER BY seq LIMIT $3', [afterSeq, nodeId, limit]);
  return r.rows.map(toChange);
}

/**
 * Changements destinés à une instance locale : données de son établissement (et comptes des parents
 * de ses élèves, même rattachés à d'autres écoles), hors changements qu'elle a elle-même produits.
 */
export async function collectForNode(pool: pg.Pool, node: { id: string; schoolId: string }, afterSeq: number, limit = 1000) {
  const r = await pool.query(`
    SELECT * FROM sync_log l
    WHERE l.seq > $1 AND l.origin <> $2 AND (
      l.school_id = $3
      OR (l.table_name IN ('brandings', 'brand_assets') AND l.school_id IS NULL)
      OR (l.table_name = 'users' AND l.row->>'role' = 'PARENT' AND l.pk IN (
        SELECT g.parent_id::text FROM guardianships g JOIN students s ON s.id = g.student_id WHERE s.school_id = $3))
    )
    ORDER BY l.seq LIMIT $4`, [afterSeq, node.id, node.schoolId, limit]);
  const changes = r.rows.map(toChange);
  // Un nouveau rattachement peut viser un parent ancien : on joint son compte (dernière version).
  const parentIds = [...new Set(changes.filter((c) => c.tableName === 'guardianships' && c.row).map((c) => String(c.row!.parent_id)))]
    .filter((id) => !changes.some((c) => c.tableName === 'users' && c.pk === id));
  if (parentIds.length) {
    const u = await pool.query(`SELECT * FROM (SELECT DISTINCT ON (pk) * FROM sync_log WHERE table_name = 'users' AND pk = ANY($1) ORDER BY pk, seq DESC) u WHERE u.row->>'role' = 'PARENT'`, [parentIds]);
    changes.unshift(...u.rows.map((x) => ({ ...toChange(x), seq: 0 })));
  }
  const last = r.rows.length ? Number(r.rows[r.rows.length - 1].seq) : afterSeq;
  return { changes, cursor: last, hasMore: r.rows.length === limit };
}

const newer = (a: { changedAt: string; origin: string }, b: { changedAt: string; origin: string }) => {
  const ta = new Date(a.changedAt).getTime(), tb = new Date(b.changedAt).getTime();
  return ta !== tb ? ta > tb : a.origin >= b.origin;
};

/**
 * Applique des changements distants. Exécuté avec le rôle propriétaire en mode réplication
 * (triggers et contraintes de clés étrangères suspendus le temps de la transaction).
 */
export async function applyChanges(pool: pg.Pool, changes: Change[]) {
  const out = { applied: 0, skipped: 0, conflicts: 0 };
  if (!changes.length) return out;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query("SET LOCAL session_replication_role = 'replica'");
    for (const c of changes) {
      if (!ALLOWED.has(c.tableName) || !/^[0-9a-f-]{36}$/i.test(c.pk) || (c.op !== 'U' && c.op !== 'D') || (c.op === 'U' && (!c.row || c.row.id !== c.pk))) {
        out.skipped++;
        continue;
      }
      await client.query('SAVEPOINT chg');
      try {
        const cur = await client.query('SELECT changed_at, origin FROM sync_log WHERE table_name = $1 AND pk = $2 ORDER BY seq DESC LIMIT 1', [c.tableName, c.pk]);
        if (cur.rows[0] && newer({ changedAt: cur.rows[0].changed_at, origin: cur.rows[0].origin }, c)) {
          await client.query('RELEASE SAVEPOINT chg');
          out.skipped++;
          continue;
        }
        const t = q(c.tableName);
        if (c.op === 'D') {
          await client.query(`DELETE FROM ${t} WHERE id = $1`, [c.pk]);
        } else {
          const cols = (await columnsOf(client, c.tableName)).filter((x) => !(SKIP_ON_INSERT[c.tableName] ?? []).includes(x));
          const upd = cols.filter((x) => x !== 'id' && !LOCAL_ONLY.includes(x));
          const list = cols.map(q).join(', ');
          await client.query(
            `INSERT INTO ${t} (${list}) SELECT ${list} FROM jsonb_populate_record(NULL::${t}, $1::jsonb)
             ON CONFLICT (id) DO UPDATE SET ${upd.map((x) => `${q(x)} = EXCLUDED.${q(x)}`).join(', ')}`, [JSON.stringify(c.row)]);
        }
        await client.query(
          'INSERT INTO sync_log (table_name, pk, op, school_id, row, changed_at, origin) VALUES ($1, $2, $3, $4, $5, $6, $7)',
          [c.tableName, c.pk, c.op, c.schoolId, c.row ? JSON.stringify(c.row) : null, c.changedAt, c.origin]);
        await client.query('RELEASE SAVEPOINT chg');
        out.applied++;
      } catch (e) {
        await client.query('ROLLBACK TO SAVEPOINT chg');
        await client.query('INSERT INTO sync_conflicts (school_id, table_name, pk, incoming, error, origin) VALUES ($1, $2, $3, $4, $5, $6)',
          [c.schoolId, c.tableName, c.pk, JSON.stringify(c), (e as Error).message.slice(0, 500), c.origin]);
        out.conflicts++;
      }
    }
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw e;
  } finally {
    client.release();
  }
  return out;
}

export async function getState(pool: pg.Pool, key: string, def = '0') {
  const r = await pool.query('SELECT value FROM sync_state WHERE key = $1', [key]);
  return r.rows[0]?.value ?? def;
}
export async function setState(pool: pg.Pool, key: string, value: string) {
  await pool.query('INSERT INTO sync_state (key, value, updated_at) VALUES ($1, $2, now()) ON CONFLICT (key) DO UPDATE SET value = $2, updated_at = now()', [key, value]);
}
