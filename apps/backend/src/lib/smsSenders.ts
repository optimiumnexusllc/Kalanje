/**
 * Registre des noms d'expéditeur SMS (Sender ID).
 *
 * Au Mali comme ailleurs, un nom d'expéditeur alphanumérique doit être enregistré par le fournisseur SMS auprès des
 * opérateurs (Orange, Moov Africa Malitel, Telecel) avant de s'afficher sur les téléphones ; sinon le message est
 * bloqué ou réécrit. Cycle de vie :
 *
 *   PENDING  ── soumission automatique (API du fournisseur) ──▶ SUBMITTED ──▶ APPROVED | REJECTED
 *      └──────────── ou décision du super-administrateur ──────────────────▶ APPROVED | REJECTED
 *   APPROVED ──▶ REVOKED (retrait)
 *
 * Tant qu'un nom n'est pas APPROUVÉ, les SMS de l'établissement partent sous l'expéditeur approuvé de la plateforme
 * et sont automatiquement signés du nom de l'établissement : aucun SMS n'est perdu, aucun n'est anonyme.
 */
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { adminDb, schema } from '../db/index.js';
import { config } from '../config.js';

const { smsSenders, schools } = schema;
export type SenderStatus = 'PENDING' | 'SUBMITTED' | 'APPROVED' | 'REJECTED' | 'REVOKED';
const scopeCond = (schoolId: string | null) => (schoolId ? eq(smsSenders.schoolId, schoolId) : isNull(smsSenders.schoolId));
const sameName = (sender: string) => sql`lower(${smsSenders.sender}) = lower(${sender})`;

/** Crée la demande d'un nom (idempotent). Le nom par défaut de la plateforme est réputé enregistré par l'opérateur. */
export async function requestSender(schoolId: string | null, sender: string, userId: string | null) {
  if (!schoolId && sender.toLowerCase() === config.sms.sender.toLowerCase()) return null;
  const [ex] = await adminDb.select().from(smsSenders).where(and(scopeCond(schoolId), sameName(sender)));
  if (ex) {
    // Une demande refusée ou retirée peut être renouvelée (après correction du dossier)
    if (ex.status === 'REJECTED' || ex.status === 'REVOKED') {
      const [r] = await adminDb.update(smsSenders).set({ status: 'PENDING', reason: null, requestedBy: userId, requestedAt: new Date(), submittedAt: null, decidedAt: null, decidedBy: null, updatedAt: new Date() })
        .where(eq(smsSenders.id, ex.id)).returning();
      return r;
    }
    return ex;
  }
  const [r] = await adminDb.insert(smsSenders).values({ schoolId, sender, status: 'PENDING', requestedBy: userId, provider: config.sms.senderApiUrl ? 'api' : 'manuel' }).returning();
  return r;
}

/** Expéditeur approuvé de la plateforme (ou celui configuré chez le fournisseur). */
export async function platformSender(desired: string) {
  if (desired.toLowerCase() === config.sms.sender.toLowerCase()) return config.sms.sender;
  const [r] = await adminDb.select().from(smsSenders).where(and(isNull(smsSenders.schoolId), sameName(desired), eq(smsSenders.status, 'APPROVED')));
  return r ? r.sender : config.sms.sender;
}

/** Expéditeur réellement utilisé pour un établissement, et l'état de sa demande. */
export async function resolveSender(schoolId: string | null, desired: string, platformDesired: string) {
  const fallback = await platformSender(platformDesired);
  if (!schoolId || desired.toLowerCase() === platformDesired.toLowerCase()) return { sender: schoolId ? fallback : await platformSender(desired), approved: true, status: 'APPROVED' as SenderStatus };
  const [r] = await adminDb.select().from(smsSenders).where(and(eq(smsSenders.schoolId, schoolId), sameName(desired)));
  if (r?.status === 'APPROVED') return { sender: r.sender, approved: true, status: r.status as SenderStatus };
  return { sender: fallback, approved: false, status: (r?.status ?? 'PENDING') as SenderStatus };
}

/** Décision (super-administrateur ou retour du fournisseur). */
export async function decideSender(id: string, status: 'APPROVED' | 'REJECTED' | 'REVOKED', opts: { reason?: string | null; providerRef?: string | null; userId?: string | null } = {}) {
  const [r] = await adminDb.update(smsSenders).set({
    status, reason: opts.reason ?? null, ...(opts.providerRef ? { providerRef: opts.providerRef } : {}),
    decidedAt: new Date(), decidedBy: opts.userId ?? null, updatedAt: new Date(),
  }).where(eq(smsSenders.id, id)).returning();
  return r;
}

// ─── Fournisseur : API générique d'enregistrement ───
// POST {url}            { sender, organisation, city, purpose, sample }  →  { reference, status? }
// GET  {url}/{reference}                                                 →  { status: pending|approved|rejected, reason? }
const STATUS_MAP: Record<string, SenderStatus> = { approved: 'APPROVED', active: 'APPROVED', rejected: 'REJECTED', denied: 'REJECTED', pending: 'SUBMITTED', submitted: 'SUBMITTED' };
const call = async (method: string, url: string, body?: unknown) => {
  const r = await fetch(url, { method, signal: AbortSignal.timeout(20_000), headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${config.sms.senderApiToken}` }, body: body ? JSON.stringify(body) : undefined });
  if (!r.ok) throw new Error(`fournisseur SMS ${r.status}`);
  return (await r.json()) as { reference?: string; status?: string; reason?: string };
};

/** Tâche périodique (serveur central) : soumet les demandes et récupère les décisions du fournisseur. */
export async function syncSenderRequests() {
  if (!config.sms.senderApiUrl) return { submitted: 0, decided: 0 };
  let submitted = 0, decided = 0;
  const pending = await adminDb.select({ r: smsSenders, s: schools }).from(smsSenders).leftJoin(schools, eq(schools.id, smsSenders.schoolId)).where(eq(smsSenders.status, 'PENDING')).limit(50);
  for (const { r, s } of pending) {
    const res = await call('POST', config.sms.senderApiUrl, {
      sender: r.sender, organisation: s?.name ?? 'Plateforme Kalanjɛ', city: s?.city ?? null,
      purpose: 'Informations scolaires aux familles : notes, absences, paiements, annonces',
      sample: `Nouvelle note — Awa : Mathématiques 16/20. ${s?.name ?? ''}`.trim(),
    }).catch(() => null);
    if (!res?.reference) continue;
    const st = STATUS_MAP[(res.status ?? 'submitted').toLowerCase()] ?? 'SUBMITTED';
    await adminDb.update(smsSenders).set({ status: st, providerRef: res.reference, provider: 'api', submittedAt: new Date(), updatedAt: new Date(), ...(st !== 'SUBMITTED' ? { decidedAt: new Date() } : {}) }).where(eq(smsSenders.id, r.id));
    submitted++;
  }
  const waiting = await adminDb.select().from(smsSenders).where(and(eq(smsSenders.status, 'SUBMITTED'), sql`${smsSenders.providerRef} IS NOT NULL`)).limit(100);
  for (const r of waiting) {
    const res = await call('GET', `${config.sms.senderApiUrl.replace(/\/$/, '')}/${encodeURIComponent(r.providerRef!)}`).catch(() => null);
    const st = res?.status ? STATUS_MAP[res.status.toLowerCase()] : undefined;
    if (st === 'APPROVED' || st === 'REJECTED') { await decideSender(r.id, st, { reason: res?.reason ?? null }); decided++; }
  }
  return { submitted, decided };
}

export async function listSenders(statuses?: SenderStatus[]) {
  return adminDb.select({ r: smsSenders, schoolName: schools.name }).from(smsSenders).leftJoin(schools, eq(schools.id, smsSenders.schoolId))
    .where(statuses?.length ? inArray(smsSenders.status, statuses) : undefined).orderBy(sql`${smsSenders.requestedAt} desc`).limit(500);
}
