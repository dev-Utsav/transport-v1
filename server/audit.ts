import "server-only";

import { auditDiff } from "@/lib/audit-diff";
import { sessionUserId } from "@/server/auth";
import type { Tx } from "@/server/db";
import { auditLog } from "@/server/db/schema";
import { requestContext } from "@/server/request-context";

type Action = "create" | "update" | "cancel";

/**
 * Every write goes through here inside its transaction, so the history can't drift from the data.
 * - Stores only the fields that changed, secrets removed (lib/audit-diff.ts): callers may pass
 *   whole rows.
 * - Records who (from the signed cookie, no query) and where from (server/request-context.ts).
 *   On the practice desk the actor is left empty: logins live in the real database.
 * The table is append-only (drizzle/0003).
 */
export async function logChange(
  tx: Tx,
  entity: string,
  entityId: number,
  action: Action,
  before: unknown,
  after: unknown,
): Promise<void> {
  const [actorId, context] = await Promise.all([sessionUserId(), requestContext()]);
  const diff = auditDiff(before, after);
  await tx.insert(auditLog).values({
    actorId: context.desk === "practice" ? null : actorId,
    entity,
    entityId,
    action,
    before: diff.before,
    after: diff.after,
    ...context,
  });
}
