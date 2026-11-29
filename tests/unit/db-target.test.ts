import { describe, expect, it } from "vitest";

import { practiceDeskTarget, realDeskTarget } from "@/lib/db-target";

const session = "postgres://u:p@aws-0-ap-south-1.pooler.supabase.com:5432/postgres";
const pool = "postgres://u:p@aws-0-ap-south-1.pooler.supabase.com:6543/postgres";

describe("database targets (EMAXCONNSESSION fix, 2026-11-27)", () => {
  it("the real desk uses the transaction pooler when it is configured", () => {
    expect(realDeskTarget({ DATABASE_URL: session, DATABASE_POOL_URL: pool })).toEqual({
      url: pool,
      mode: "transaction",
      max: 5,
    });
  });

  it("the practice desk stays on the session pooler (search_path), one connection", () => {
    expect(practiceDeskTarget({ DATABASE_URL: session, DATABASE_POOL_URL: pool })).toEqual({
      url: session,
      mode: "session",
      max: 1,
    });
  });

  it("no live database configured: both desks use the embedded one", () => {
    expect(realDeskTarget({})).toBeNull();
    expect(practiceDeskTarget({})).toBeNull();
  });
});

describe("no connection left open while Vercel pauses an instance (slow clicks, 2026-11-27)", () => {
  it("idle connections close soon", async () => {
    const { IDLE_CLOSE_SECONDS } = await import("@/lib/db-target");
    // Short, so a quiet instance doesn't run (and bill) for long after each burst.
    expect(IDLE_CLOSE_SECONDS).toBeLessThanOrEqual(10);
  });

  it("the pool closes idle connections and keeps the instance awake until it has", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync("server/db/index.ts", "utf8");
    expect(src).toMatch(/idleTimeoutMillis:\s*IDLE_CLOSE_SECONDS \* 1000/);
    expect(src).toMatch(/attachDatabasePool\(pool\)/);
  });
});

describe("pages with many reads at once don't hang on the transaction pooler (300 s, 2026-11-29)", () => {
  // postgres.js pipelined Home's ~13 parallel reads onto 3 connections and Supavisor lost replies:
  // on staging 6/15 then 0/15 reads, and every later query on the instance waited too. pg sends
  // one query at a time per connection: 40/40 parallel reads, every round. Its tuning can't be
  // changed (max_pipeline 0 broke every transaction, 2026-11-28), so the live driver is pg.
  it("the live desks use node-postgres, with a timeout the client enforces", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync("server/db/index.ts", "utf8");
    expect(src).toMatch(/import\("drizzle-orm\/node-postgres"\)/);
    expect(src).not.toMatch(/import\("postgres"\)|drizzle-orm\/postgres-js/);
    expect(src).toMatch(/query_timeout:\s*QUERY_TIMEOUT_MS/);
  });

  it("a lost reply fails well inside Vercel's 300 s", async () => {
    const { QUERY_TIMEOUT_MS } = await import("@/lib/db-target");
    expect(QUERY_TIMEOUT_MS).toBeGreaterThan(0);
    expect(QUERY_TIMEOUT_MS).toBeLessThanOrEqual(30_000);
  });
});

describe("practice desk never uses Supabase's direct host (Take the tour: ENOTFOUND, 2026-11-27)", () => {
  const direct = "postgres://postgres:p@db.abcdefghijklmnop.supabase.co:5432/postgres";
  const poolUser =
    "postgres://postgres.abcdefghijklmnop:p@aws-1-ap-south-1.pooler.supabase.com:6543/postgres";

  it("direct host (IPv6 only, unreachable from Vercel) → the session pooler on the pool's host", () => {
    expect(practiceDeskTarget({ DATABASE_URL: direct, DATABASE_POOL_URL: poolUser })).toEqual({
      url: "postgres://postgres.abcdefghijklmnop:p@aws-1-ap-south-1.pooler.supabase.com:5432/postgres",
      mode: "session",
      max: 1,
    });
  });

  it("a session pooler URL is used as it is", () => {
    expect(practiceDeskTarget({ DATABASE_URL: session, DATABASE_POOL_URL: poolUser })?.url).toBe(
      session,
    );
  });

  it("direct host with no pool URL: kept (nothing better to use)", () => {
    expect(practiceDeskTarget({ DATABASE_URL: direct })?.url).toBe(direct);
  });
});
