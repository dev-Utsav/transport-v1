import { and, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { EMPTY_FORM } from "@/lib/form";
import { SESSION_COOKIE } from "@/lib/session";
import { saveRolePermissions } from "@/server/actions/roles";
import { AccessError, assertCan, getActor } from "@/server/auth";
import { auditLog, rolePermissions, roles } from "@/server/db/schema";
import { getRole, listRoles } from "@/server/queries/roles";
import { setupTestDb } from "@/tests/fixtures/db";
import { expectRedirect, makeStaff, run, signInAs } from "@/tests/fixtures/factories";
import { cookieJar } from "@/tests/fixtures/signals";

const testDb = setupTestDb();

async function roleId(key: string): Promise<number> {
  const [r] = await testDb().db.select({ id: roles.id }).from(roles).where(eq(roles.key, key));
  if (!r) throw new Error(`no role ${key}`);
  return r.id;
}

async function keysOf(id: number): Promise<string[]> {
  const rows = await testDb()
    .db.select({ key: rolePermissions.permissionKey })
    .from(rolePermissions)
    .where(eq(rolePermissions.roleId, id));
  return rows.map((r) => r.key).sort();
}

async function roleAudits(id: number): Promise<number> {
  const rows = await testDb()
    .db.select({ id: auditLog.id })
    .from(auditLog)
    .where(and(eq(auditLog.entity, "role"), eq(auditLog.entityId, id)));
  return rows.length;
}

function roleForm(id: number, keys: string[]): FormData {
  const data = new FormData();
  data.set("roleId", String(id));
  for (const k of keys) data.append("permission", k);
  return data;
}

describe("Settings → Roles: the admin sets what each role may do", () => {
  it("lists every role with how many permissions and logins it has", async () => {
    const list = await listRoles();
    const driver = list.find((r) => r.key === "driver");
    expect(driver).toMatchObject({ name: "Driver", isSystem: true, permissionCount: 3 });
    expect(list.find((r) => r.key === "admin")?.userCount).toBeGreaterThanOrEqual(1);
    expect((await getRole(await roleId("driver")))?.permissions).toEqual([
      "trips.view",
      "trips.advance",
      "trips.deliver",
    ]);
  });

  it("replaces a role's permissions and records the change", async () => {
    const id = await roleId("helper");
    const url = await expectRedirect(() =>
      saveRolePermissions(EMPTY_FORM, roleForm(id, ["trips.view", "gst.view"])),
    );
    expect(url).toBe(`/settings/roles/${id}?saved=1`);
    expect(await keysOf(id)).toEqual(["gst.view", "trips.view"]);
    const [entry] = await testDb()
      .db.select()
      .from(auditLog)
      .where(and(eq(auditLog.entity, "role"), eq(auditLog.entityId, id)));
    expect(entry?.before).toEqual({
      permissions: ["challans.view", "trips.view", "trips.all", "trips.load"],
    });
    expect(entry?.after).toEqual({ permissions: ["trips.view", "gst.view"] });
  });

  it("stores the View an action's screens need, even when it was unticked", async () => {
    const id = await roleId("helper");
    expect(
      await expectRedirect(() => saveRolePermissions(EMPTY_FORM, roleForm(id, ["trips.deliver"]))),
    ).toBe(`/settings/roles/${id}?saved=1`);
    expect(await keysOf(id)).toEqual(["trips.deliver", "trips.view"]);
  });

  it("an empty save leaves the role with nothing", async () => {
    const id = await roleId("helper");
    expect(await expectRedirect(() => saveRolePermissions(EMPTY_FORM, roleForm(id, [])))).toBe(
      `/settings/roles/${id}?saved=1`,
    );
    expect(await keysOf(id)).toEqual([]);
  });
});

describe("Settings → Roles: refusals (nothing written)", () => {
  it("never changes the Admin role", async () => {
    const id = await roleId("admin");
    const before = await keysOf(id);
    const out = await run(() => saveRolePermissions(EMPTY_FORM, roleForm(id, ["trips.view"])));
    expect(out).toMatchObject({ state: { ok: false, errors: { roleId: "invalid" } } });
    expect(await keysOf(id)).toEqual(before);
    expect(await roleAudits(id)).toBe(0);
  });

  it("refuses to give 'manage users and roles' to another role", async () => {
    const id = await roleId("office");
    const before = await keysOf(id);
    const out = await run(() =>
      saveRolePermissions(EMPTY_FORM, roleForm(id, ["challans.view", "users.manage"])),
    );
    expect(out).toMatchObject({ state: { ok: false, errors: { permission: "invalid" } } });
    expect(await keysOf(id)).toEqual(before);
  });

  it("refuses a key the code doesn't know", async () => {
    const id = await roleId("office");
    const before = await keysOf(id);
    const out = await run(() =>
      saveRolePermissions(EMPTY_FORM, roleForm(id, ["challans.view", "everything.all"])),
    );
    expect(out).toMatchObject({ state: { ok: false, errors: { permission: "invalid" } } });
    expect(await keysOf(id)).toEqual(before);
  });

  it("refuses a role that doesn't exist or is switched off", async () => {
    const missing = await run(() => saveRolePermissions(EMPTY_FORM, roleForm(99999, [])));
    expect(missing).toMatchObject({ state: { ok: false, errors: { roleId: "invalid" } } });
    const [off] = await testDb()
      .db.insert(roles)
      .values({ name: "Old", isActive: false })
      .returning();
    if (!off) throw new Error("insert failed");
    const out = await run(() => saveRolePermissions(EMPTY_FORM, roleForm(off.id, ["gst.view"])));
    expect(out).toMatchObject({ state: { ok: false, errors: { roleId: "invalid" } } });
    expect(await keysOf(off.id)).toEqual([]);
  });

  it.each(["office", "driver", "helper"] as const)("refuses %s (only users.manage)", async (r) => {
    await signInAs(testDb().db, r);
    const id = await roleId(r);
    const before = await keysOf(id);
    const out = await run(() =>
      saveRolePermissions(EMPTY_FORM, roleForm(id, ["settings.manage", "salary.view"])),
    );
    expect(out).toMatchObject({ state: { failure: "denied" } });
    expect(await keysOf(id)).toEqual(before);
    expect(await roleAudits(id)).toBe(0);
  });
});

describe("a grant or revoke applies on the person's next request", () => {
  it("a driver loses Deliver the moment the admin unticks it, and gets it back", async () => {
    const { db } = testDb();
    const driverRole = await roleId("driver");
    const driverStaff = await makeStaff(db, { role: "driver" });
    const admin = await signInAs(db, "admin");
    const adminCookie = cookieJar.get(SESSION_COOKIE) ?? "";
    const driver = await signInAs(db, "driver", { staffId: driverStaff.id });
    const driverCookie = cookieJar.get(SESSION_COOKIE) ?? "";
    expect((await getActor())?.permissions.has("trips.deliver")).toBe(true);

    cookieJar.set(SESSION_COOKIE, adminCookie);
    expect((await getActor())?.id).toBe(admin.id);
    expect(
      await expectRedirect(() =>
        saveRolePermissions(EMPTY_FORM, roleForm(driverRole, ["trips.view", "trips.advance"])),
      ),
    ).toBe(`/settings/roles/${driverRole}?saved=1`);

    // The driver's very next request: no Deliver, without signing out or a new cookie.
    cookieJar.set(SESSION_COOKIE, driverCookie);
    const actor = await getActor();
    expect(actor?.id).toBe(driver.id);
    expect(actor?.permissions.has("trips.deliver")).toBe(false);
    await expect(assertCan("trips.deliver")).rejects.toBeInstanceOf(AccessError);

    cookieJar.set(SESSION_COOKIE, adminCookie);
    await expectRedirect(() =>
      saveRolePermissions(
        EMPTY_FORM,
        roleForm(driverRole, ["trips.view", "trips.advance", "trips.deliver"]),
      ),
    );
    cookieJar.set(SESSION_COOKIE, driverCookie);
    expect((await getActor())?.permissions.has("trips.deliver")).toBe(true);
  });
});
