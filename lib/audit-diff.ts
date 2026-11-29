/**
 * What goes into the change history (`audit_log.before` / `after`): only the fields that changed,
 * with secrets removed here, in one place, whatever a caller passes in. A new record is stored
 * whole; a cancelled one keeps what it was.
 */

/** Never stored, whatever row is passed in. */
const SECRET_KEYS = new Set(["passwordHash", "password_hash", "sessionVersion", "data"]);
/** Noise every row has; the history row has its own time. */
const SKIPPED_KEYS = new Set(["createdAt"]);

type Fields = Record<string, unknown>;

export type AuditDiff = { before: Fields | null; after: Fields | null };

function isRecord(value: unknown): value is Fields {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** JSON-safe value: dates as ISO text, bytes never stored. */
function normalise(value: unknown): unknown {
  if (value instanceof Date) return value.toISOString();
  if (value instanceof Uint8Array) return "[binary]";
  if (Array.isArray(value)) return value.map(normalise);
  if (isRecord(value)) return clean(value);
  return value;
}

function clean(row: Fields): Fields {
  const out: Fields = {};
  for (const [key, value] of Object.entries(row)) {
    if (SECRET_KEYS.has(key) || SKIPPED_KEYS.has(key) || value === undefined) continue;
    out[key] = normalise(value);
  }
  return out;
}

function asFields(value: unknown): Fields | null {
  if (value === null || value === undefined) return null;
  return isRecord(value) ? clean(value) : { value: normalise(value) };
}

export function auditDiff(before: unknown, after: unknown): AuditDiff {
  const b = asFields(before);
  const a = asFields(after);
  if (!b || !a) return { before: b, after: a };
  const changedBefore: Fields = {};
  const changedAfter: Fields = {};
  for (const key of new Set([...Object.keys(b), ...Object.keys(a)])) {
    const old = b[key] ?? null;
    const now = a[key] ?? null;
    if (JSON.stringify(old) === JSON.stringify(now)) continue;
    changedBefore[key] = old;
    changedAfter[key] = now;
  }
  return { before: changedBefore, after: changedAfter };
}
