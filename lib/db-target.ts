/**
 * Which Postgres connection each desk uses on the live database, and how many connections one
 * server instance may hold.
 *
 * Supabase's session pooler (DATABASE_URL, port 5432) gives every client connection its own
 * server connection, 15 in all. Vercel starts a new instance per burst of requests, each with its
 * own pool, so a few instances used every slot and the rest failed with EMAXCONNSESSION
 * (2026-11-27). The transaction pooler (DATABASE_POOL_URL, port 6543) lends a server connection
 * only for one transaction (a lone query is its own transaction), so many instances share the
 * same 15.
 *
 * - Real desk: transaction pooler, through node-postgres (`pg`). It needs nothing from a session
 *   (plain queries and BEGIN…COMMIT, unnamed statements). `pg` sends one query at a time per
 *   connection; postgres.js pipelined them and Supavisor lost replies (300 s hangs, 2026-11-29).
 * - Practice desk: session pooler. It depends on `search_path=practice` for the whole connection,
 *   which a transaction pooler doesn't keep. One connection: it is rarely used.
 * - Migrations (scripts/migrate.ts) also stay on DATABASE_URL: they hold an advisory lock.
 */

export type DbEnv = {
  DATABASE_URL?: string | undefined;
  DATABASE_POOL_URL?: string | undefined;
  VERCEL_ENV?: string | undefined;
};

export type DbTarget = {
  url: string;
  mode: "transaction" | "session";
  /** Connections this instance may open. */
  max: number;
};

export function practiceDeskTarget(env: DbEnv): DbTarget | null {
  if (!env.DATABASE_URL) return null;
  return {
    url: sessionPoolerUrl(env.DATABASE_URL, env.DATABASE_POOL_URL),
    mode: "session",
    max: 1,
  };
}

/** Supabase's direct host, `db.<ref>.supabase.co`: IPv6 only, so Vercel can't resolve it. */
const DIRECT_HOST = /^db\.[a-z0-9]+\.supabase\.co$/;

/**
 * A session-mode URL Vercel can reach. Production's DATABASE_URL pointed at the direct host and
 * Take the tour failed with `getaddrinfo ENOTFOUND` (2026-11-27). Supavisor serves session mode
 * (5432) on the same host and login as the transaction pooler (6543), so the pool URL on 5432 is
 * the session pooler.
 */
function sessionPoolerUrl(url: string, poolUrl: string | undefined): string {
  if (!poolUrl || !DIRECT_HOST.test(new URL(url).hostname)) return url;
  const session = new URL(poolUrl);
  session.port = "5432";
  return session.toString();
}

export function realDeskTarget(env: DbEnv): DbTarget | null {
  if (env.DATABASE_POOL_URL) return { url: env.DATABASE_POOL_URL, mode: "transaction", max: 5 };
  if (!env.DATABASE_URL) return null; // local: embedded PGlite
  return withoutPoolUrl(env, env.DATABASE_URL);
}

/**
 * DATABASE_URL is set but DATABASE_POOL_URL is not: the session pooler is all we have.
 * TODO(you): decide what production does here. See the note in the reply.
 */
function withoutPoolUrl(env: DbEnv, sessionUrl: string): DbTarget {
  void env;
  return { url: sessionUrl, mode: "session", max: 5 };
}

/**
 * Idle connections close after this many seconds (`pg` `idleTimeoutMillis`).
 *
 * Vercel pauses an instance between requests. A paused instance can't run that timer, so its
 * connections stayed open, the pooler dropped them, and the next request's queries waited on
 * dead sockets: 10-19 s clicks and pages hanging for minutes (2026-11-27). `attachDatabasePool`
 * (@vercel/functions) keeps the instance awake after each request until they have closed.
 */
export const IDLE_CLOSE_SECONDS = 5;

/**
 * A query whose reply hasn't come after this long fails (`pg` `query_timeout`, measured in the
 * app). The `statement_timeout` startup parameter is ignored through the transaction pooler, and
 * a reply lost in the pooler isn't running in Postgres anyway, so only the client can end the
 * wait. A failed read's connection is thrown away; a transaction's is closed when idle.
 */
export const QUERY_TIMEOUT_MS = 15_000;
