import type { Request } from 'express';
import { db, schema } from '../db/index.js';

export async function audit(req: Request | null, entry: {
  action: string; entity: string; entityId?: string | null; before?: unknown; after?: unknown; schoolId?: string | null;
}) {
  try {
    await db.insert(schema.auditLogs).values({
      schoolId: entry.schoolId ?? req?.user?.schoolId ?? null,
      userId: req?.user?.id ?? null,
      action: entry.action,
      entity: entry.entity,
      entityId: entry.entityId ?? null,
      before: (entry.before ?? null) as never,
      after: (entry.after ?? null) as never,
      ip: req?.ip ?? null,
    });
  } catch (e) {
    console.error('[audit] échec', e);
  }
}
