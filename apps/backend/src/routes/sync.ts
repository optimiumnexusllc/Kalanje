import crypto from 'node:crypto';
import { Router, raw, type NextFunction, type Request, type Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { and, desc, eq, isNull } from 'drizzle-orm';
import { config } from '../config.js';
import { adminDb, adminPool, db, schema } from '../db/index.js';
import { applyChanges, collectForNode, getState, SYNC_TABLES, type Change } from '../lib/sync.js';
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

/** Clés étrangères des tables synchronisées : colonne → table référencée. */
const FKS: Record<string, Record<string, string>> = {
  academic_years: {}, periods: { year_id: 'academic_years' }, subjects: {},
  classes: { year_id: 'academic_years', main_teacher_id: 'users' },
  class_subjects: { class_id: 'classes', subject_id: 'subjects', teacher_id: 'users' },
  students: { class_id: 'classes' }, guardianships: { parent_id: 'users', student_id: 'students' },
  assessments: { class_subject_id: 'class_subjects', period_id: 'periods', created_by: 'users' },
  grades: { assessment_id: 'assessments', student_id: 'students' },
  report_comments: { student_id: 'students', period_id: 'periods', class_subject_id: 'class_subjects', author_id: 'users' },
  homework: { class_subject_id: 'class_subjects', created_by: 'users' }, resources: { class_subject_id: 'class_subjects', created_by: 'users' },
  files: { uploaded_by: 'users' }, timetable_slots: { class_id: 'classes', class_subject_id: 'class_subjects' },
  attendance: { student_id: 'students', class_id: 'classes', recorded_by: 'users', justified_by: 'users' },
  announcements: { author_id: 'users' }, announcement_reads: { announcement_id: 'announcements', user_id: 'users' },
  conversations: { parent_id: 'users', staff_id: 'users', student_id: 'students' }, messages: { conversation_id: 'conversations', sender_id: 'users' },
  notifications: { user_id: 'users', student_id: 'students' },
  fee_items: { year_id: 'academic_years', class_id: 'classes' }, payments: { student_id: 'students', fee_item_id: 'fee_items', recorded_by: 'users' },
  audit_logs: {}, brandings: {}, brand_assets: {}, custom_domains: {},
  courses: { class_subject_id: 'class_subjects', created_by: 'users' }, course_lessons: { course_id: 'courses' },
  quizzes: { class_subject_id: 'class_subjects', course_id: 'courses', lesson_id: 'course_lessons', created_by: 'users' },
  quiz_questions: { quiz_id: 'quizzes' }, quiz_attempts: { quiz_id: 'quizzes', student_id: 'students' },
  lesson_progress: { lesson_id: 'course_lessons', student_id: 'students' },
  self_assessments: { student_id: 'students', class_subject_id: 'class_subjects' },
};
/** Références qui doivent désigner un compte parent (jamais un personnel ni un super-administrateur). */
const PARENT_REFS = new Set(['guardianships.parent_id', 'conversations.parent_id']);
/** Champs d'un compte parent partagé entre plusieurs établissements qu'une instance locale ne peut pas modifier. */
const PARENT_IDENTITY = ['school_id', 'role', 'phone', 'email', 'password_hash', 'mfa_enabled', 'mfa_secret', 'is_active', 'token_version'];

type Pending = Map<string, Record<string, unknown>>;
const one = async (sql: string, args: unknown[]) => (await adminPool.query(sql, args)).rows[0] as Record<string, unknown> | undefined;

async function parentLinked(parentId: string, schoolId: string, pending: Pending) {
  for (const [k, r] of pending) if (k.startsWith('guardianships:') && r.parent_id === parentId && r.school_id === schoolId) return true;
  return !!(await one('SELECT 1 FROM guardianships g JOIN students s ON s.id = g.student_id WHERE g.parent_id = $1 AND s.school_id = $2 LIMIT 1', [parentId, schoolId]));
}

/** Une référence est-elle dans le périmètre du nœud ? (ligne déjà présente au central ou acceptée dans le même lot) */
async function refAllowed(node: Node, table: string, col: string, refTable: string, id: string, pending: Pending) {
  const p = pending.get(`${refTable}:${id}`);
  if (refTable === 'users') {
    const u = p ?? await one('SELECT role, school_id FROM users WHERE id = $1', [id]);
    if (!u) return false;
    if (PARENT_REFS.has(`${table}.${col}`)) return u.role === 'PARENT' && (u.school_id === node.schoolId || await parentLinked(id, node.schoolId, pending));
    if (u.school_id === node.schoolId) return true;
    if (u.role === 'PARENT') return parentLinked(id, node.schoolId, pending);
    return u.role === 'SUPER_ADMIN' && !['user_id', 'teacher_id', 'main_teacher_id', 'staff_id'].includes(col);
  }
  const r = p ?? await one(`SELECT school_id FROM ${refTable} WHERE id = $1`, [id]);
  return !!r && r.school_id === node.schoolId;
}

/**
 * Une instance locale n'écrit que dans le périmètre de son établissement. Pour chaque changement :
 * la clé annoncée est bien celle écrite, la ligne existante (si elle existe) appartient au nœud,
 * et chaque clé étrangère désigne une ligne du même établissement. Les déclencheurs et contraintes
 * étant suspendus pendant l'application (mode réplication), ces contrôles sont la seule barrière.
 */
async function authorizeIncoming(node: Node, c: Change, pending: Pending): Promise<string | null> {
  if (!(SYNC_TABLES as readonly string[]).includes(c.tableName) || !/^[0-9a-f-]{36}$/i.test(c.pk)) return 'table non synchronisée';
  if (c.origin !== node.id) return 'origine usurpée';
  const row = c.row as Record<string, unknown> | null;
  if (c.op === 'U' && (!row || row.id !== c.pk)) return 'identifiant de ligne incohérent';
  if (c.tableName === 'schools') return c.pk === node.schoolId && c.op === 'U' ? null : 'établissement hors périmètre';

  if (c.tableName === 'users') {
    if (c.op === 'D') return 'suppression de compte interdite depuis une instance locale';
    const role = String(row!.role);
    if (!['SCHOOL_ADMIN', 'TEACHER', 'PARENT', 'STUDENT'].includes(role)) return 'rôle interdit';
    // Compte élève : rattaché à un élève du même établissement
    if (role === 'STUDENT' && row!.student_id && !(await refAllowed(node, 'users', 'student_id', 'students', String(row!.student_id), pending))) return 'élève hors périmètre';
    const cur = await one(`SELECT ${PARENT_IDENTITY.join(', ')} FROM users WHERE id = $1`, [c.pk]);
    if (cur && cur.role !== role) return 'changement de rôle interdit';
    if (role !== 'PARENT') return row!.school_id === node.schoolId && (!cur || cur.school_id === node.schoolId) ? null : 'personnel d’un autre établissement';
    if (!cur) return row!.school_id === node.schoolId ? null : 'parent d’un autre établissement';
    if (cur.school_id === node.schoolId && row!.school_id === node.schoolId) return null;
    // Compte parent créé par un autre établissement : seules les données non sensibles peuvent changer
    if (!(await parentLinked(c.pk, node.schoolId, pending))) return 'parent non rattaché à l’établissement';
    const same = (k: string) => JSON.stringify(row![k] ?? null) === JSON.stringify(cur[k] instanceof Date ? (cur[k] as Date).toISOString() : cur[k] ?? null);
    const changed = PARENT_IDENTITY.filter((k) => k in row! && !same(k));
    return changed.length ? `identité d’un parent partagé non modifiable (${changed.join(', ')})` : null;
  }

  if (c.schoolId !== node.schoolId) return 'donnée d’un autre établissement';
  const existing = await one(`SELECT school_id FROM ${c.tableName} WHERE id = $1`, [c.pk]);
  if (existing && existing.school_id !== node.schoolId) return 'ligne appartenant à un autre établissement';
  if (c.tableName === 'audit_logs' && (c.op === 'D' || existing)) return 'journal d’audit en ajout seul';
  if (c.op === 'D') return null;
  if (row!.school_id !== node.schoolId) return 'donnée incohérente';
  for (const [col, refTable] of Object.entries(FKS[c.tableName] ?? {})) {
    const v = row![col];
    if (v === null || v === undefined) continue;
    if (typeof v !== 'string' || !/^[0-9a-f-]{36}$/i.test(v)) return `référence invalide (${col})`;
    if (!(await refAllowed(node, c.tableName, col, refTable, v, pending))) return `référence hors périmètre (${col})`;
  }
  if (c.tableName === 'files') {
    const sp = String(row!.storage_path);
    if (!SAFE_STORAGE.test(sp)) return 'chemin de stockage invalide';
    const clash = await one('SELECT id FROM files WHERE storage_path = $1 AND id <> $2', [sp, c.pk]);
    const prev = await one('SELECT storage_path FROM files WHERE id = $1', [c.pk]);
    if (clash || [...pending].some(([k, r]) => k.startsWith('files:') && k !== `files:${c.pk}` && r.storage_path === sp)) return 'chemin de stockage déjà utilisé';
    if (prev && prev.storage_path !== sp) return 'chemin de stockage non modifiable';
  }
  return null;
}

syncNodeRouter.post('/push', async (req, res) => {
  const node = req.syncNode!;
  const { changes } = parse(z.object({ changes: z.array(zChange).max(1000) }), req.body);
  const accepted: Change[] = [];
  const pending: Pending = new Map();
  let refused = 0;
  for (const c of changes as Change[]) {
    const why = await authorizeIncoming(node, c, pending).catch(() => 'changement illisible');
    if (why) {
      refused++;
      await adminPool.query('INSERT INTO sync_conflicts (school_id, table_name, pk, incoming, error, origin) VALUES ($1,$2,$3,$4,$5,$6)',
        [node.schoolId, c.tableName, c.pk, JSON.stringify(c), `Refusé : ${why}`, node.id]);
    } else {
      accepted.push(c);
      if (c.op === 'U' && c.row) pending.set(`${c.tableName}:${c.pk}`, c.row as Record<string, unknown>);
    }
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
const centralUrl = (req: Request) => config.publicUrl || `${req.protocol}://${req.get('host')}`;
/** Code lisible au téléphone ou recopiable : KJ-XXXX-XXXX-XXXX-XXXX (≈ 80 bits, sans caractères ambigus). */
const ALPHA = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const newEnrollCode = () => `KJ-${Array.from({ length: 4 }, () => Array.from({ length: 4 }, () => ALPHA[crypto.randomInt(ALPHA.length)]).join('')).join('-')}`;
const ENROLL_TTL_H = 24;
const installCommand = (req: Request, code: string) => `curl -fsSL ${config.installScriptUrl} | sudo bash -s -- edge --central ${centralUrl(req)} --code ${code}`;

syncAdminRouter.post('/nodes', async (req, res) => {
  if (config.nodeRole !== 'central') throw badRequest('L’enrôlement se fait sur le serveur central');
  const { name } = parse(z.object({ name: z.string().min(2).max(80) }), req.body);
  const token = `snk_${randomToken(40)}`;
  const code = newEnrollCode();
  const [n] = await db.insert(syncNodes).values({ schoolId: schoolScope(req), name, tokenHash: sha256(token), createdBy: me(req).id,
    enrollCodeHash: sha256(code), enrollExpiresAt: new Date(Date.now() + ENROLL_TTL_H * 3600_000) }).returning();
  await audit(req, { action: 'SYNC_NODE_CREATE', entity: 'sync_node', entityId: n.id, after: { name } });
  res.status(201).json({
    id: n.id, name: n.name, token, enrollmentCode: code, enrollmentExpiresAt: n.enrollExpiresAt, installCommand: installCommand(req, code),
    env: `NODE_ROLE=edge\nNODE_ID=${n.id}\nSYNC_TOKEN=${token}\nCENTRAL_URL=${centralUrl(req)}`,
  });
});

/** Nouveau code d'enrôlement (réinstallation ou remplacement du mini-PC). L'ancien jeton reste valide jusqu'à l'enrôlement. */
syncAdminRouter.post('/nodes/:id/enrollment-code', async (req, res) => {
  const code = newEnrollCode();
  const [n] = await db.update(syncNodes).set({ enrollCodeHash: sha256(code), enrollExpiresAt: new Date(Date.now() + ENROLL_TTL_H * 3600_000) })
    .where(and(eq(syncNodes.id, parse(zId, req.params.id)), eq(syncNodes.schoolId, schoolScope(req)), isNull(syncNodes.revokedAt))).returning();
  if (!n) throw notFound();
  await audit(req, { action: 'SYNC_NODE_ENROLL_CODE', entity: 'sync_node', entityId: n.id });
  res.json({ enrollmentCode: code, enrollmentExpiresAt: n.enrollExpiresAt, installCommand: installCommand(req, code) });
});

// ═══ Enrôlement automatique d'une instance locale (appelé par install.sh) ═══
export const syncEnrollRouter = Router();
syncEnrollRouter.use(rateLimit({ windowMs: 15 * 60_000, limit: config.isTest ? 1000 : 10, standardHeaders: true, legacyHeaders: false }));
/**
 * Échange un code à usage unique contre la configuration de l'instance : identifiant, NOUVEAU jeton de synchronisation
 * (l'ancien est invalidé) et clé de chiffrement commune (secrets MFA synchronisés). Transmis uniquement en HTTPS.
 */
syncEnrollRouter.post('/', async (req, res) => {
  if (config.nodeRole !== 'central') throw forbidden('Ce serveur n’est pas un serveur central');
  const { code } = parse(z.object({ code: z.string().trim().toUpperCase().regex(/^KJ(-[A-Z0-9]{4}){4}$/, 'Code d’enrôlement invalide') }), req.body);
  const [n] = await adminDb.select().from(syncNodes).where(and(eq(syncNodes.enrollCodeHash, sha256(code)), isNull(syncNodes.revokedAt)));
  if (!n || !n.enrollExpiresAt || n.enrollExpiresAt < new Date()) throw unauthorized('Code d’enrôlement inconnu ou expiré : générez-en un nouveau dans la console (Synchronisation)');
  const token = `snk_${randomToken(40)}`;
  await adminDb.update(syncNodes).set({ tokenHash: sha256(token), enrollCodeHash: null, enrollExpiresAt: null, enrolledAt: new Date(), lastIp: req.ip ?? null }).where(eq(syncNodes.id, n.id));
  const [school] = await adminDb.select({ name: schema.schools.name, slug: schema.schools.slug }).from(schema.schools).where(eq(schema.schools.id, n.schoolId));
  // Hors contexte de requête authentifiée : écriture directe dans le journal d'audit chaîné
  await adminDb.insert(schema.auditLogs).values({ schoolId: n.schoolId, userId: null, action: 'SYNC_NODE_ENROLLED', entity: 'sync_node', entityId: n.id, after: { ip: req.ip ?? null } as never, ip: req.ip ?? null });
  res.json({ nodeId: n.id, syncToken: token, encryptionKey: config.encryptionKey, centralUrl: centralUrl(req), school });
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

