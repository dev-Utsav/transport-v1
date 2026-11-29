import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { PERMISSIONS, isPermission, type Permission } from "@/lib/access";
import { EMPTY_FORM } from "@/lib/form";
import { AccessError } from "@/server/auth";
import { and, eq, ne } from "drizzle-orm";

import { auditLog } from "@/server/db/schema";
import { securityLogsSettled } from "@/server/security-log";
import { setupTestDb } from "@/tests/fixtures/db";
import { signInWithPermissions } from "@/tests/fixtures/factories";

/**
 * Every server action, posted directly (as a crafted request would, past any hidden button) by
 * a login holding EVERY permission except the ones the action checks: refused, nothing written.
 * Once an admin can mix permissions freely (Settings → Roles), this is what proves one role can't
 * reach another's work. Signing in / out, the language and leaving the practice desk are open to
 * any signed-in person by design (opening it, and the tour, are the admin's).
 */
const OPEN = new Set(["login", "setupFirstAdmin", "logout", "setLang", "changePassword"]);

type Checked = { file: string; name: string; needs: Permission[] };

function actionsWithChecks(): Checked[] {
  const out: Checked[] = [];
  for (const file of readdirSync("server/actions")) {
    const src = readFileSync(path.join("server/actions", file), "utf8");
    const fns = [...src.matchAll(/export async function (\w+)\([^)]*\)[^{]*\{([\s\S]*?)\n\}/g)];
    for (const [, name, body] of fns) {
      if (!name || !body || OPEN.has(name)) continue;
      const call = /assertCan\(([^)]*)\)/.exec(body)?.[1] ?? "";
      const needs = [...call.matchAll(/"([a-z]+\.[a-z]+)"/g)].flatMap(([, k]) =>
        k && isPermission(k) ? [k] : [],
      );
      // assertCan() with no key: any signed-in person (leaving the practice desk).
      if (needs.length === 0) continue;
      out.push({ file: file.replace(/\.ts$/, ""), name, needs });
    }
  }
  return out;
}

const modules = import.meta.glob<Record<string, unknown>>("/server/actions/*.ts");

/** The action, called the way its form calls it: (prev state, form data) or (form data). */
async function load(file: string, name: string): Promise<(data: FormData) => Promise<unknown>> {
  const loader = modules[`/server/actions/${file}.ts`];
  if (!loader) throw new Error(`no module ${file}`);
  const fn = (await loader())[name];
  if (typeof fn !== "function") throw new Error(`${file}.${name} is not a function`);
  const args = (data: FormData) => (fn.length >= 2 ? [EMPTY_FORM, data] : [data]);
  return async (data) => Reflect.apply(fn, undefined, args(data));
}

/** Refused = AccessError("denied") thrown, or a form state marked "denied". */
async function outcome(call: () => Promise<unknown>): Promise<string> {
  try {
    const state: unknown = await call();
    if (typeof state === "object" && state !== null && "failure" in state) {
      return String(state.failure);
    }
    return `allowed: ${JSON.stringify(state)}`;
  } catch (err) {
    if (err instanceof AccessError) return err.reason;
    return `threw: ${err instanceof Error ? err.message : String(err)}`;
  }
}

const testDb = setupTestDb({ signedIn: false });

/** History rows other than refusals: a refused action must add none. */
async function changes(): Promise<number> {
  const rows = await testDb()
    .db.select({ id: auditLog.id })
    .from(auditLog)
    .where(ne(auditLog.action, "denied"));
  return rows.length;
}

/** The refusals recorded for one login. */
async function refusals(actorId: number): Promise<number> {
  await securityLogsSettled();
  const rows = await testDb()
    .db.select({ id: auditLog.id })
    .from(auditLog)
    .where(and(eq(auditLog.action, "denied"), eq(auditLog.actorId, actorId)));
  return rows.length;
}
const ACTIONS = actionsWithChecks();

describe("server actions refuse anyone without their permission", () => {
  it("finds every guarded action", () => {
    expect(ACTIONS.length).toBeGreaterThan(25);
    expect(ACTIONS.map((a) => a.name)).toContain("saveRolePermissions");
  });

  it.each(ACTIONS.map((a) => [`${a.file}.${a.name}`, a] as const))(
    "%s: refused with every other permission, nothing written",
    async (_label, { file, name, needs }) => {
      const { db } = testDb();
      const others = PERMISSIONS.filter((p) => !needs.includes(p));
      const { user } = await signInWithPermissions(db, others);
      const before = await changes();
      const action = await load(file, name);
      const data = new FormData();
      const result = await outcome(() => action(data));
      expect(result, `${file}.${name} needs ${needs.join(" or ")}`).toBe("denied");
      expect(await changes()).toBe(before);
      // ...and the attempt itself is in the history.
      expect(await refusals(user.id)).toBe(1);
    },
  );

  it.each(ACTIONS.map((a) => [`${a.file}.${a.name}`, a] as const))(
    "%s: refused with no permission at all",
    async (_label, { file, name }) => {
      await signInWithPermissions(testDb().db, []);
      const action = await load(file, name);
      const data = new FormData();
      const result = await outcome(() => action(data));
      expect(result).toBe("denied");
    },
  );
});

describe("the Drivers screen (masters.manage) can't reach staff on the Salary side", () => {
  // Found 2026-11-29: kind=driver with an employee's id hid or renamed salaried staff, which
  // needs salary.manage. The row decides, not the form's `kind`.
  it("hiding: refused for anyone who isn't a driver, nothing changes", async () => {
    const { db } = testDb();
    const { makeStaff } = await import("@/tests/fixtures/factories");
    const { toggleMaster } = await import("@/server/actions/masters");
    const { staff } = await import("@/server/db/schema");
    const { eq } = await import("drizzle-orm");
    const clerk = await makeStaff(db, {
      role: "office",
      onPayroll: true,
      monthlySalary: 1_500_000,
      joinedOn: "2026-01-01",
    });
    await signInWithPermissions(db, ["masters.manage"]);
    const data = new FormData();
    data.set("kind", "driver");
    data.set("id", String(clerk.id));
    expect(await outcome(() => toggleMaster(data))).toBe("denied");
    const [row] = await db.select().from(staff).where(eq(staff.id, clerk.id));
    expect(row?.isActive).toBe(true);
  });

  it("editing: the driver form can't rename an employee", async () => {
    const { db } = testDb();
    const { makeStaff } = await import("@/tests/fixtures/factories");
    const { saveDriver } = await import("@/server/actions/masters");
    const { staff } = await import("@/server/db/schema");
    const { eq } = await import("drizzle-orm");
    const clerk = await makeStaff(db, { role: "office", name: "Clerk Asha" });
    await signInWithPermissions(db, ["masters.manage"]);
    const data = new FormData();
    data.set("id", String(clerk.id));
    data.set("name", "Renamed");
    data.set("phone", "9800000001");
    expect(await outcome(() => saveDriver(EMPTY_FORM, data))).toBe("denied");
    const [row] = await db.select().from(staff).where(eq(staff.id, clerk.id));
    expect(row?.name).toBe("Clerk Asha");
  });

  it("a real driver is still hidden and edited from the Drivers screen", async () => {
    const { db } = testDb();
    const { makeStaff, run } = await import("@/tests/fixtures/factories");
    const { saveDriver, toggleMaster } = await import("@/server/actions/masters");
    const { staff } = await import("@/server/db/schema");
    const { eq } = await import("drizzle-orm");
    const driver = await makeStaff(db, { role: "driver", name: "Mahesh" });
    await signInWithPermissions(db, ["masters.manage"]);
    const hide = new FormData();
    hide.set("kind", "driver");
    hide.set("id", String(driver.id));
    await toggleMaster(hide);
    const edit = new FormData();
    edit.set("id", String(driver.id));
    edit.set("name", "Mahesh Patel");
    edit.set("phone", "9800000002");
    expect(await run(() => saveDriver(EMPTY_FORM, edit))).toEqual({
      redirect: "/settings/drivers?saved=1",
    });
    const [row] = await db.select().from(staff).where(eq(staff.id, driver.id));
    expect(row).toMatchObject({ isActive: false, name: "Mahesh Patel" });
  });
});

describe("without 'See all trips', every trip action works only on their own trips", () => {
  // Every default role with these permissions also saw all trips, so nothing checked it; an
  // admin can now give a driver Load or Edit trips without trips.all (2026-11-29).
  async function scoped(keys: Permission[]) {
    const { db } = testDb();
    const f = await import("@/tests/fixtures/factories");
    const me = await f.makeStaff(db, { role: "driver" });
    const other = await f.makeStaff(db, { role: "driver" });
    const mine = await f.makeTrip(db, { driverId: me.id, status: "loading" });
    const theirs = await f.makeTrip(db, { driverId: other.id, status: "loading" });
    // Parcels are booked by the admin, before signing in with the limited role.
    await f.signInAs(db, "admin");
    const waiting = await f.bookChallan(db);
    const onTheirs = await f.bookChallan(db, { tripId: theirs.id });
    await signInWithPermissions(db, ["trips.view", ...keys], { staffId: me.id });
    return { db, f, me, other, mine, theirs, waiting, onTheirs };
  }
  const tripOf = async (id: number) => {
    const { db } = testDb();
    const { challans } = await import("@/server/db/schema");
    const { eq } = await import("drizzle-orm");
    const [row] = await db.select().from(challans).where(eq(challans.id, id));
    return row;
  };

  it("Load parcels: not onto someone else's truck", async () => {
    const { f, mine, theirs, waiting } = await scoped(["trips.load"]);
    const { loadOnTrip } = await import("@/server/actions/flow");
    expect(await outcome(() => loadOnTrip(f.form({ tripId: theirs.id, ids: waiting })))).toBe(
      "denied",
    );
    expect((await tripOf(waiting))?.tripId).toBeNull();
    await f.run(() => loadOnTrip(f.form({ tripId: mine.id, ids: waiting })));
    expect((await tripOf(waiting))?.tripId).toBe(mine.id);
  });

  it("Load parcels: can't take a parcel off someone else's truck", async () => {
    const { f, theirs, onTheirs } = await scoped(["trips.load"]);
    const { unloadFromTrip } = await import("@/server/actions/flow");
    expect(await outcome(() => unloadFromTrip(f.form({ id: onTheirs })))).toBe("denied");
    expect((await tripOf(onTheirs))?.tripId).toBe(theirs.id);
  });

  it("Edit trips: can't correct the status or edit someone else's trip", async () => {
    const { db, f, me, theirs } = await scoped(["trips.manage"]);
    const { saveTrip, setTripStatus } = await import("@/server/actions/trips");
    const { trips } = await import("@/server/db/schema");
    const { eq } = await import("drizzle-orm");
    expect(
      await outcome(() => setTripStatus(f.form({ id: theirs.id, status: "in_transit" }))),
    ).toBe("denied");
    const edit = {
      id: theirs.id,
      truckId: theirs.truckId,
      driverId: me.id,
      fromPlace: "Kadodara",
      toPlace: "Pune",
      departOn: theirs.departOn,
    };
    expect(await outcome(() => saveTrip(EMPTY_FORM, f.form(edit)))).toBe("denied");
    const [row] = await db.select().from(trips).where(eq(trips.id, theirs.id));
    expect(row).toMatchObject({ status: "loading", toPlace: theirs.toPlace });
  });

  it("Create trips: only with themselves as the driver", async () => {
    const { f, me, other, mine } = await scoped(["trips.manage"]);
    const { saveTrip } = await import("@/server/actions/trips");
    const fields = {
      truckId: mine.truckId,
      fromPlace: "Kadodara",
      toPlace: "Nashik",
      departOn: mine.departOn,
    };
    expect(
      await outcome(() => saveTrip(EMPTY_FORM, f.form({ ...fields, driverId: other.id }))),
    ).toBe("denied");
    expect(await outcome(() => saveTrip(EMPTY_FORM, f.form({ ...fields, driverId: "" })))).toBe(
      "denied",
    );
    const out = await f.run(() => saveTrip(EMPTY_FORM, f.form({ ...fields, driverId: me.id })));
    expect(out).toMatchObject({ redirect: expect.stringMatching(/^\/trips\/\d+\?saved=1$/) });
  });
});
