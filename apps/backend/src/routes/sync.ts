import { Router, raw, type NextFunction, type Request, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { and, desc, eq, isNull } from 'drizzle-orm';
import { config } from '../config.js';
import { adminDb, adminPool, db, schema } from '../db/index.js';
import { applyChanges, collectForNode, getState, type Change } from '../lib/sync.js';
import { storagePath, syncCycle, SAFE_STORAGE } from '../lib/workers.js';
import { parse, zId } from '../lib/validate.js';
import { badRequest, forbidden, notFound, unauthorized } from '../lib/errors.js';
import { randomToken, sha256 } from '../lib/tokens.js';
import { ADMINS, me, requireRole } from '../middleware/auth.js';
import { schoolScope } from '../lib/access.js';
import { audit } from '../lib/audit.js';

const { syncNodes, syncConflicts } = schema;

// ═══ Points d'accès machine-à-machine (serveur central) — authentifiés par jeton d'instance ═══
export const syncNodeRouter = Router();
syncNodeRouter.use(rateLimit({ windowMs: 60_000, limit: config.isTest ? 100_000 : 600, standardHeaders: true, legacyHeaders: false }));

type Node = { id: string; schoolId: string; name: string };
declare module 'express-serve-static-core' { interface Request { syncNode?: Node } }

async function nodeAuth(req: Request, _res: Response, next: NextFunction) {
  try {
    if (config.nodeRole !== 'central') throw forbidden('Ce serveur n’est pas un serveur central');
    const h = req.headers.authorization;
    if (!h?.startsWith('Bearer ') || h.length < 40) throw unauthorized('Jeton d’instance manquant');
    const [n] = await adminDb.select().from(syncNodes).where(and(eq(syncNodes.tokenHash, sha256(h.slice(7))), isNull(syncNodes.revokedAt)));
    if (!n) throw unauthorized('Jeton d’instance invalide ou révoqué');
    await adminDb.update(syncNodes).set({ lastSeenAt: new Date(), lastIp: req.ip ?? null }).where(eq(syncNodes.id, n.id));
    req.syncNode = { id: n.id, schoolId: n.schoolId, name: n.name };
    next();
  } catch (e) { next(e); }
}
syncNodeRouter.use(nodeAuth);

const zChange = z.object({
  seq: z.number().int().nonnegative(), tableName: z.string().max(40), pk: z.string().uuid(), op: z.enum(['U', 'D']),
  schoolId: z.string().uuid().nullable(), row: z.record(z.string(), z.unknown()).nullable(), changedAt: z.string().datetime({ offset: true }), origin: z.string().max(64),
});

/**
 * Une instance locale ne peut écrire que dans le périmètre de son établissement :
 * jamais un autre établissement, jamais un compte super-admin ou un personnel d'une autre école.
 */
async function authorizeIncoming(node: Node, c: Change): Promise<string | null> {
  if (c.origin !== node.id) return 'origine usurpée';
  const row = c.row as Record<string, unknown> | null;
  if (c.tableName === 'schools') return c.pk === node.schoolId && c.op === 'U' ? null : 'établissement hors périmètre';
  if (c.tableName === 'users') {
    if (c.op === 'D') return 'suppression de compte interdite depuis une instance locale';
    const role = String(row?.role);
    if (!['SCHOOL_ADMIN', 'TEACHER', 'PARENT'].includes(role)) return 'rôle interdit';
    const ex = await adminPool.query('SELECT role, school_id FROM users WHERE id = $1', [c.pk]);
    const cur = ex.rows[0];
    if (cur && cur.role !== role) return 'changement de rôle interdit';
    if (role !== 'PARENT') return row?.school_id === node.schoolId && (!cur || cur.school_id === node.schoolId) ? null : 'personnel d’un autre établissement';
    if (row?.school_id === node.schoolId) return null;
    const linked = await adminPool.query('SELECT 1 FROM guardianships g JOIN students s ON s.id = g.student_id WHERE g.parent_id = $1 AND s.school_id = $2 LIMIT 1', [c.pk, node.schoolId]);
    return linked.rowCount ? null : 'parent non rattaché à l’établissement';
  }
  if (c.schoolId !== node.schoolId) return 'donnée d’un autre établissement';
  if (row && row.school_id !== undefined && row.school_id !== node.schoolId) return 'donnée incohérente';
  return null;
}

syncNodeRouter.post('/push', async (req, res) => {
  const node = req.syncNode!;
  const { changes } = parse(z.object({ changes: z.array(zChange).max(1000) }), req.body);
  const accepted: Change[] = [];
  let refused = 0;
  for (const c of changes as Change[]) {
    const why = await authorizeIncoming(node, c);
    if (why) {
      refused++;
      await adminPool.query('INSERT INTO sync_conflicts (school_id, table_name, pk, incoming, error, origin) VALUES ($1,$2,$3,$4,$5,$6)',
        [node.schoolId, c.tableName, c.pk, JSON.stringify(c), `Refusé : ${why}`, node.id]);
    } else accepted.push(c);
  }
  const r = await applyChanges(adminPool, accepted);
  const needFiles = accepted.filter((c) => c.tableName === 'files' && c.op === 'U' && c.row && SAFE_STORAGE.test(String(c.row.storage_path))
    && !fs.existsSync(storagePath(String(c.row.storage_path)))).map((c) => c.pk);
  res.json({ ...r, refused, needFiles });
});

syncNodeRouter.get('/pull', async (req, res) => {
  const after = Number(parse(z.object({ after: z.coerce.number().int().nonnegative().default(0) }), req.query).after);
  res.json(await collectForNode(adminPool, req.syncNode!, after));
});

async function nodeFile(req: Request) {
  const id = parse(zId, req.params.id);
  const r = await adminPool.query('SELECT storage_path, school_id FROM files WHERE id = $1', [id]);
  const f = r.rows[0];
  if (!f) throw notFound();
  if (f.school_id !== req.syncNode!.schoolId) throw forbidden();
  return storagePath(f.storage_path);
}

syncNodeRouter.get('/files/:id', async (req, res) => {
  const p = await nodeFile(req);
  if (!fs.existsSync(p)) throw notFound('Contenu absent');
  res.setHeader('Content-Type', 'application/octet-stream');
  fs.createReadStream(p).pipe(res);
});

syncNodeRouter.put('/files/:id', raw({ type: 'application/octet-stream', limit: `${config.maxUploadMb}mb` }), async (req, res) => {
  const p = await nodeFile(req);
  if (!Buffer.isBuffer(req.body) || !req.body.length) throw badRequest('Contenu vide');
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, req.body);
  res.json({ ok: true });
});

// ═══ Administration de la synchronisation (utilisateurs authentifiés) ═══
export const syncAdminRouter = Router();
syncAdminRouter.use(requireRole(...ADMINS));

syncAdminRouter.get('/status', async (req, res) => {
  const sid = me(req).role === 'SUPER_ADMIN' ? (req.headers['x-school-id'] as string | undefined) : me(req).schoolId;
  const pushCursor = Number(await getState(adminPool, 'push_cursor'));
  const pending = config.nodeRole === 'edge'
    ? Number((await adminPool.query('SELECT count(*) FROM sync_log WHERE origin = $1 AND seq > $2', [config.nodeId, pushCursor])).rows[0].count) : 0;
  const conflicts = sid ? Number((await adminPool.query('SELECT count(*) FROM sync_conflicts WHERE resolved_at IS NULL AND school_id = $1', [sid])).rows[0].count) : 0;
  res.json({
    role: config.nodeRole, nodeId: config.nodeId, centralUrl: config.nodeRole === 'edge' ? config.centralUrl : null,
    lastSuccessAt: (await getState(adminPool, 'last_success_at', '')) || null,
    lastAttemptAt: (await getState(adminPool, 'last_attempt_at', '')) || null,
    lastError: (await getState(adminPool, 'last_error', '')) || null,
    pendingChanges: pending, openConflicts: conflicts, intervalSec: config.syncIntervalSec,
  });
});

syncAdminRouter.post('/now', async (_req, res) => {
  if (config.nodeRole !== 'edge') throw badRequest('Disponible uniquement sur une instance locale');
  try { res.json({ ok: true, ...(await syncCycle()) }); }
  catch (e) { res.status(503).json({ error: `Serveur central injoignable : ${(e as Error).message}` }); }
});

syncAdminRouter.get('/nodes', async (req, res) => {
  const rows = await db.select().from(syncNodes).where(eq(syncNodes.schoolId, schoolScope(req))).orderBy(desc(syncNodes.createdAt));
  res.json(rows.map(({ tokenHash: _t, ...n }) => ({ ...n, online: !!n.lastSeenAt && Date.now() - n.lastSeenAt.getTime() < 5 * 60_000 })));
});

/** Enrôle une instance locale : le jeton n'est affiché qu'une seule fois. */
syncAdminRouter.post('/nodes', async (req, res) => {
  if (config.nodeRole !== 'central') throw badRequest('L’enrôlement se fait sur le serveur central');
  const { name } = parse(z.object({ name: z.string().min(2).max(80) }), req.body);
  const token = `snk_${randomToken(40)}`;
  const [n] = await db.insert(syncNodes).values({ schoolId: schoolScope(req), name, tokenHash: sha256(token), createdBy: me(req).id }).returning();
  await audit(req, { action: 'SYNC_NODE_CREATE', entity: 'sync_node', entityId: n.id, after: { name } });
  res.status(201).json({ id: n.id, name: n.name, token, env: `NODE_ROLE=edge\nNODE_ID=${n.id}\nSYNC_TOKEN=${token}\nCENTRAL_URL=${config.publicUrl || `${req.protocol}://${req.get('host')}`}` });
});

syncAdminRouter.delete('/nodes/:id', async (req, res) => {
  const [n] = await db.update(syncNodes).set({ revokedAt: new Date() }).where(and(eq(syncNodes.id, parse(zId, req.params.id)), eq(syncNodes.schoolId, schoolScope(req)))).returning();
  if (!n) throw notFound();
  await audit(req, { action: 'SYNC_NODE_REVOKE', entity: 'sync_node', entityId: n.id });
  res.json({ ok: true });
});

syncAdminRouter.get('/conflicts', async (req, res) => {
  const rows = await db.select().from(syncConflicts).where(and(eq(syncConflicts.schoolId, schoolScope(req)), isNull(syncConflicts.resolvedAt)))
    .orderBy(desc(syncConflicts.createdAt)).limit(200);
  res.json(rows);
});

syncAdminRouter.post('/conflicts/:id/resolve', async (req, res) => {
  const { action } = parse(z.object({ action: z.enum(['dismiss', 'retry']) }), req.body);
  const [c] = await db.select().from(syncConflicts).where(and(eq(syncConflicts.id, parse(zId, req.params.id)), eq(syncConflicts.schoolId, schoolScope(req))));
  if (!c) throw notFound();
  let result: unknown = null;
  if (action === 'retry') {
    if (c.error.startsWith('Refusé')) throw badRequest('Un changement refusé pour raison de sécurité ne peut pas être rejoué');
    result = await applyChanges(adminPool, [c.incoming as Change]);
  }
  await db.update(syncConflicts).set({ resolvedAt: new Date(), resolvedBy: me(req).id }).where(eq(syncConflicts.id, c.id));
  await audit(req, { action: 'SYNC_CONFLICT_RESOLVE', entity: 'sync_conflict', entityId: c.id, after: { action } });
  res.json({ ok: true, result });
});

