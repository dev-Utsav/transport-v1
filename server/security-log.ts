import "server-only";

import { waitUntil } from "@vercel/functions";

import { getRealDb } from "@/server/db";
import { auditLog } from "@/server/db/schema";
import { requestContext } from "@/server/request-context";

export type SecurityEvent = "login" | "login_failed" | "logout" | "denied";

/**
 * Sign-ins and refused attempts, in the same append-only history as record changes:
 * entity "session" (login, login_failed, logout) or "access" (denied). Always the real database
 * (logins live there, also on the practice desk), its own insert outside any transaction, and it
 * never fails the request it records: a history write must not lock anyone out.
 */
export async function logSecurity(
  action: SecurityEvent,
  detail: { actorId: number | null; entityId?: number; info?: Record<string, unknown> },
): Promise<void> {
  try {
    const [db, context] = await Promise.all([getRealDb(), requestContext()]);
    await db.insert(auditLog).values({
      actorId: detail.actorId,
      entity: action === "denied" ? "access" : "session",
      entityId: detail.entityId ?? detail.actorId ?? 0,
      action,
      before: null,
      after: detail.info ?? null,
      ...context,
    });
  } catch (err) {
    console.error(`[security-log] ${action} not recorded`, err);
  }
}

const pending = new Set<Promise<void>>();

/**
 * logSecurity without waiting: for refusals raised inside a transaction. On the embedded database
 * (one connection) waiting there would never finish; here the refusal throws at once, the
 * transaction rolls back, then the insert runs. `waitUntil` keeps the Vercel function alive for it.
 */
export function logSecurityLater(
  action: SecurityEvent,
  detail: Parameters<typeof logSecurity>[1],
): void {
  const write = logSecurity(action, detail).finally(() => pending.delete(write));
  pending.add(write);
  waitUntil(write);
}

/** Tests: wait for the refusals recorded so far. */
export async function securityLogsSettled(): Promise<void> {
  await Promise.all([...pending]);
}
