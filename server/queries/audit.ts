import "server-only";

import { and, desc, eq } from "drizzle-orm";

import { can, getActor } from "@/server/auth";
import { getDb } from "@/server/db";
import { auditLog } from "@/server/db/schema";

/**
 * Change history of one record, newest first, for those holding `audit.view` (the admin by
 * default); empty for everyone else, without a query. The check lives here, not on each page,
 * so no screen can show the history without it (it was shown to anyone, 2026-11-29).
 */
export async function historyOf(entity: string, entityId: number) {
  const actor = await getActor();
  if (!actor || !can(actor, "audit.view")) return [];
  const db = await getDb();
  return db
    .select({
      id: auditLog.id,
      action: auditLog.action,
      at: auditLog.at,
      before: auditLog.before,
      after: auditLog.after,
    })
    .from(auditLog)
    .where(and(eq(auditLog.entity, entity), eq(auditLog.entityId, entityId)))
    .orderBy(desc(auditLog.at))
    .limit(30);
}
