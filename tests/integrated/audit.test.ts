import { and, desc, eq, sql } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";

import { EMPTY_FORM } from "@/lib/form";
import { login, logout } from "@/server/actions/session";
import { saveTrip } from "@/server/actions/trips";
import { saveUser } from "@/server/actions/users";
import { loadOnTrip } from "@/server/actions/flow";
import { AccessError, assertCan } from "@/server/auth";
import { auditLog, roles } from "@/server/db/schema";
import { resetSample, seedSampleIfEmpty } from "@/server/db/sample";
import { securityLogsSettled } from "@/server/security-log";
import { setupTestDb } from "@/tests/fixtures/db";
import { RedirectSignal } from "@/tests/fixtures/signals";
import {
  TEST_PASSWORD,
  bookChallan,
  expectRedirect,
  form,
  makeStaff,
  makeTrip,
  makeUser,
  signInAs,
  signInWithPermissions,
} from "@/tests/fixtures/factories";

vi.hoisted(() => {
  process.env.APP_PASSWORD = "setup-key-123";
});

const testDb = setupTestDb();

/** The database refused the statement because the history is append-only (cause of Drizzle's error). */
async function expectAppendOnly(statement: Promise<unknown>): Promise<void> {
  const err: unknown = await statement.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err, "the statement went through").toBeInstanceOf(Error);
  const text = err instanceof Error ? `${err.message} ${String(err.cause)}` : "";
  expect(text).toMatch(/append-only/);
}

/** Runs a sign-in action, which redirects on success. */
async function settle(call: () => Promise<unknown>): Promise<void> {
  try {
    await call();
  } catch (err) {
    if (!(err instanceof RedirectSignal)) throw err;
  }
}

async function last(entity: string) {
  const [row] = await testDb()
    .db.select()
    .from(auditLog)
    .where(eq(auditLog.entity, entity))
    .orderBy(desc(auditLog.id))
    .limit(1);
  return row;
}

describe("the history stores what changed, and where the request came from", () => {
  it("a trip edit keeps only the changed field, with the IP and desk", async () => {
    const { db } = testDb();
    const trip = await makeTrip(db, { toPlace: "Pune" });
    await expectRedirect(() =>
      saveTrip(
        EMPTY_FORM,
        form({
          id: trip.id,
          truckId: trip.truckId,
          driverId: trip.driverId ?? "",
          fromPlace: trip.fromPlace,
          toPlace: "Nashik",
          departOn: trip.departOn,
          expectedOn: trip.expectedOn ?? "",
          note: trip.note,
        }),
      ),
    );
    const row = await last("trip");
    expect(row).toMatchObject({
      action: "update",
      before: { toPlace: "Pune" },
      after: { toPlace: "Nashik" },
      ip: "127.0.0.1",
      desk: "real",
    });
    expect(row?.actorId).not.toBeNull();
  });

  it("a user's role change shows the old and the new roles", async () => {
    const { db } = testDb();
    const office = await makeUser(db, "office");
    const [helper] = await db.select({ id: roles.id }).from(roles).where(eq(roles.key, "helper"));
    await expectRedirect(() =>
      saveUser(
        EMPTY_FORM,
        form({ id: office.id, name: office.name, login: office.login, phone: "", roleIds: helper?.id }),
      ),
    );
    const row = await last("user");
    expect(row?.before).toMatchObject({ roles: ["office"] });
    expect(row?.after).toMatchObject({ roles: ["helper"] });
    expect(JSON.stringify(row)).not.toMatch(/scrypt/);
  });
});

describe("the history can't be changed or deleted", () => {
  it("refuses UPDATE, DELETE and TRUNCATE on the real desk", async () => {
    const { db } = testDb();
    await db.insert(auditLog).values({ entity: "trip", entityId: 1, action: "update" });
    await expectAppendOnly(db.update(auditLog).set({ entity: "x" }));
    await expectAppendOnly(db.delete(auditLog));
    await expectAppendOnly(db.execute(sql`truncate audit_log`));
    expect(await db.select({ entity: auditLog.entity }).from(auditLog)).toEqual([
      { entity: "trip" },
    ]);
  });

  it("the practice desk's reset still clears its own history", async () => {
    const { practice } = testDb();
    await seedSampleIfEmpty(practice);
    await practice.insert(auditLog).values({ entity: "trip", entityId: 1, action: "update" });
    await resetSample(practice);
    const rows = await practice.select({ id: auditLog.id }).from(auditLog);
    expect(rows).toEqual([]);
    // ...and the purge setting ended with that transaction.
    await practice.insert(auditLog).values({ entity: "trip", entityId: 1, action: "update" });
    await expectAppendOnly(practice.delete(auditLog));
  });
});

describe("sign-ins and refused attempts are recorded", () => {
  it("a wrong password, an unknown name, then a sign-in and a sign-out", async () => {
    const { db } = testDb();
    const user = await makeUser(db, "office");
    await login({ error: null }, form({ login: user.login, password: "not-it" }));
    expect(await last("session")).toMatchObject({
      action: "login_failed",
      actorId: null,
      entityId: user.id,
      after: { login: user.login, reason: "wrongPassword" },
      ip: "127.0.0.1",
    });
    await login({ error: null }, form({ login: "nobody", password: "x" }));
    expect(await last("session")).toMatchObject({
      action: "login_failed",
      entityId: 0,
      after: { login: "nobody", reason: "unknownLogin" },
    });
    expect(JSON.stringify(await last("session"))).not.toContain("not-it");

    await settle(() => login({ error: null }, form({ login: user.login, password: TEST_PASSWORD })));
    expect(await last("session")).toMatchObject({ action: "login", actorId: user.id });
    await settle(() => logout());
    expect(await last("session")).toMatchObject({ action: "logout", actorId: user.id });
  });

  it("a refused permission is recorded with what it needed", async () => {
    const { db } = testDb();
    const { user } = await signInWithPermissions(db, ["challans.view"]);
    await expect(assertCan("gst.view")).rejects.toBeInstanceOf(AccessError);
    expect(await last("access")).toMatchObject({
      action: "denied",
      actorId: user.id,
      after: { need: ["gst.view"], via: "action" },
    });
  });

  it("a refusal inside a transaction is recorded once it has rolled back", async () => {
    const { db } = testDb();
    const me = await makeStaff(db, { role: "driver" });
    const other = await makeStaff(db, { role: "driver" });
    const theirs = await makeTrip(db, { driverId: other.id, status: "loading" });
    await signInAs(db, "admin");
    const parcel = await bookChallan(db);
    const { user } = await signInWithPermissions(db, ["trips.view", "trips.load"], {
      staffId: me.id,
    });
    await expect(loadOnTrip(form({ tripId: theirs.id, ids: parcel }))).rejects.toBeInstanceOf(
      AccessError,
    );
    await securityLogsSettled();
    const [row] = await db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.entity, "access"), eq(auditLog.actorId, user.id)));
    expect(row).toMatchObject({ action: "denied", after: { trip: theirs.id, via: "load" } });
  });
});
