import { describe, expect, it, vi } from "vitest";

import { completeGrant, PERMISSIONS } from "@/lib/access";
import { resetPractice, startPractice } from "@/server/actions/practice";
import { AccessError } from "@/server/auth";
import { PRACTICE_COOKIE } from "@/server/practice-flag";
import { setupTestDb } from "@/tests/fixtures/db";
import { signInAs, signInWithPermissions } from "@/tests/fixtures/factories";
import { cookieJar, RedirectSignal } from "@/tests/fixtures/signals";

const testDb = setupTestDb();

function entry(from: string, tour = true): FormData {
  const f = new FormData();
  f.set("from", from);
  if (tour) f.set("tour", "1");
  return f;
}

async function redirectOf(run: Promise<unknown>): Promise<string> {
  const err = await run.then(
    () => null,
    (e: unknown) => e,
  );
  if (!(err instanceof RedirectSignal)) throw new Error(`expected a redirect, got ${String(err)}`);
  return err.url;
}

describe("opening the practice desk (Settings → Take the tour answered 500 on live, 2026-11-27)", () => {
  it("opens on fresh sample data, with the tour", async () => {
    expect(await redirectOf(startPractice(entry("/settings")))).toBe("/?tour=start");
    expect(cookieJar.get(PRACTICE_COOKIE)).toBe("1");
  });

  it("if the practice database fails, goes back with a message, stays on the real desk", async () => {
    const { practice } = testDb();
    vi.spyOn(practice, "transaction").mockRejectedValueOnce(new Error("practice db down"));
    const log = vi.spyOn(console, "error").mockImplementation(() => {});

    expect(await redirectOf(startPractice(entry("/settings")))).toBe("/settings?practice=failed");
    expect(cookieJar.has(PRACTICE_COOKIE)).toBe(false);
    expect(String(log.mock.calls[0]?.[0])).toContain("[practice]");
    log.mockRestore();
  });

  it("only comes back to a known screen", async () => {
    const { practice } = testDb();
    vi.spyOn(practice, "transaction").mockRejectedValueOnce(new Error("down"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await redirectOf(startPractice(entry("https://evil.example/")))).toBe(
      "/?practice=failed",
    );
  });
});

describe("the tour and practice desk are the admin's", () => {
  async function refused(run: Promise<unknown>): Promise<string> {
    const err = await run.then(
      () => null,
      (e: unknown) => e,
    );
    return err instanceof AccessError ? err.reason : `not refused: ${String(err)}`;
  }

  it("office, driver and helper can't open or reset it, even by posting the form", async () => {
    const { db } = testDb();
    for (const role of ["office", "driver", "helper"] as const) {
      await signInAs(db, role, { login: `p-${role}` });
      expect(await refused(startPractice(entry("/settings"))), role).toBe("denied");
      expect(await refused(resetPractice()), role).toBe("denied");
      expect(cookieJar.has(PRACTICE_COOKIE), role).toBe(false);
    }
  });

  it("a role holding every other permission is still refused", async () => {
    const { db } = testDb();
    await signInWithPermissions(db, completeGrant(PERMISSIONS.filter((p) => p !== "users.manage")));
    expect(await refused(startPractice(entry("/more")))).toBe("denied");
    expect(cookieJar.has(PRACTICE_COOKIE)).toBe(false);
  });
});
