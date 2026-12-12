import { Router } from 'express';
import { and, desc, eq, gte, sql, type SQL } from 'drizzle-orm';
import { db, schema } from '../db/index.js';
import { ADMINS, requireRole } from '../middleware/auth.js';
import { schoolScope } from '../lib/access.js';
import { adminPool } from '../db/index.js';
import { config } from '../config.js';

const { auditLogs, users, students, attendance, classes, academicYears, payments } = schema;
export const adminRouter = Router();
adminRouter.use(requireRole(...ADMINS));

/** Indicateurs du tableau de bord de l'établissement. */
adminRouter.get('/stats/overview', async (req, res) => {
  const sid = schoolScope(req);
  const since = new Date(); since.setDate(since.getDate() - 30);
  const sinceIso = since.toISOString().slice(0, 10);
  const [year] = await db.select().from(academicYears).where(and(eq(academicYears.schoolId, sid), eq(academicYears.isCurrent, true)));
  const one = async <T>(q: Promise<T[]>) => (await q)[0];
  const st = await one(db.select({ n: sql<number>`count(*)::int`, f: sql<number>`count(*) filter (where gender = 'F')::int` })
    .from(students).where(and(eq(students.schoolId, sid), eq(students.status, 'ACTIVE'))));
  const teachers = await one(db.select({ n: sql<number>`count(*)::int` }).from(users).where(and(eq(users.schoolId, sid), eq(users.role, 'TEACHER'))));
  const parents = await one(db.select({
    n: sql<number>`count(distinct u.id)::int`,
    active: sql<number>`count(distinct u.id) filter (where u.last_login_at is not null)::int`,
  }).from(sql`users u join guardianships g on g.parent_id = u.id join students s on s.id = g.student_id`).where(sql`s.school_id = ${sid} and g.is_active`));
  const cls = year ? await one(db.select({ n: sql<number>`count(*)::int` }).from(classes).where(eq(classes.yearId, year.id))) : { n: 0 };
  const att = await one(db.select({
    abs: sql<number>`count(*) filter (where type = 'ABSENCE')::int`,
    late: sql<number>`count(*) filter (where type = 'RETARD')::int`,
    pending: sql<number>`count(*) filter (where justification_status = 'PENDING')::int`,
  }).from(attendance).where(and(eq(attendance.schoolId, sid), gte(attendance.date, sinceIso))));
  const pay = await one(db.select({ total: sql<number>`coalesce(sum(amount),0)::int`, n: sql<number>`count(*)::int` })
    .from(payments).where(and(eq(payments.schoolId, sid), gte(payments.paidAt, year ? new Date(year.startDate) : since))));
  const absByDay = await db.select({ day: attendance.date, n: sql<number>`count(*)::int` }).from(attendance)
    .where(and(eq(attendance.schoolId, sid), eq(attendance.type, 'ABSENCE'), gte(attendance.date, sinceIso)))
    .groupBy(attendance.date).orderBy(attendance.date);
  res.json({
    year: year?.label ?? null,
    students: st.n, girls: st.f, teachers: teachers.n, classes: cls.n,
    parents: parents.n, parentsActivated: parents.active,
    absences30d: att.abs, lates30d: att.late, pendingJustifications: att.pending,
    paymentsYear: pay.total, paymentsCountYear: pay.n,
    absencesByDay: absByDay,
  });
});

adminRouter.get('/audit', async (req, res) => {
  const sid = schoolScope(req);
  const conds: SQL[] = [eq(auditLogs.schoolId, sid)];
  if (req.query.entity) conds.push(eq(auditLogs.entity, String(req.query.entity)));
  if (req.query.action) conds.push(eq(auditLogs.action, String(req.query.action)));
  const rows = await db.select({ a: auditLogs, f: users.firstName, l: users.lastName, role: users.role }).from(auditLogs)
    .leftJoin(users, eq(users.id, auditLogs.userId)).where(and(...conds)).orderBy(desc(auditLogs.createdAt)).limit(300);
  res.json(rows.map((r) => ({ ...r.a, userName: r.l ? `${r.f} ${r.l}` : 'Système', userRole: r.role })));
});

/** Vérifie l'intégrité cryptographique du journal d'audit (chaîne SHA-256) du serveur et des instances locales. */
adminRouter.get('/audit/verify', async (req, res) => {
  const sid = schoolScope(req);
  const nodes = ['central', ...(await adminPool.query('SELECT id::text FROM sync_nodes WHERE school_id = $1', [sid])).rows.map((r) => r.id as string)];
  if (config.nodeRole === 'edge' && !nodes.includes(config.nodeId)) nodes.push(config.nodeId);
  const results = [];
  for (const n of nodes) {
    const r = (await adminPool.query('SELECT * FROM audit_verify($1)', [n])).rows[0];
    results.push({ node: n, checked: Number(r.checked), intact: r.broken_seq === null, brokenAt: r.broken_seq });
  }
  res.json({ verifiedAt: new Date().toISOString(), intact: results.every((r) => r.intact), nodes: results });
});
