import { describe, expect, it } from "vitest";

import {
  ADMIN_ONLY,
  DEFAULT_ROLE_PERMISSIONS,
  PERMISSIONS,
  PERMISSION_GROUPS,
  SYSTEM_ROLES,
  completeGrant,
  isGrantable,
  permissionSet,
} from "@/lib/access";
import { hashPassword, verifyPassword } from "@/lib/password";

describe("access", () => {
  it("has exactly the agreed roles", () => {
    expect([...SYSTEM_ROLES]).toEqual(["admin", "office", "driver", "helper"]);
  });
  it("gives admin every permission and nobody else logins, settings or backups", () => {
    expect([...DEFAULT_ROLE_PERMISSIONS.admin]).toEqual([...PERMISSIONS]);
    for (const role of ["office", "driver", "helper"] as const) {
      const perms: readonly string[] = DEFAULT_ROLE_PERMISSIONS[role];
      for (const adminOnly of ["users.manage", "settings.manage", "backup.download"])
        expect(perms).not.toContain(adminOnly);
    }
  });
  it("keeps cancelling money records with the admin", () => {
    for (const role of ["office", "driver", "helper"] as const) {
      const perms: readonly string[] = DEFAULT_ROLE_PERMISSIONS[role];
      expect(perms.filter((p) => p.endsWith(".cancel"))).toEqual([]);
    }
  });
  it("lets drivers deliver and helpers load, nothing about money beyond collecting", () => {
    expect([...DEFAULT_ROLE_PERMISSIONS.driver]).toContain("trips.deliver");
    expect([...DEFAULT_ROLE_PERMISSIONS.helper]).toContain("trips.load");
    const helper: readonly string[] = DEFAULT_ROLE_PERMISSIONS.helper;
    expect(helper).not.toContain("trips.deliver");
    expect(helper).not.toContain("payments.record");
  });
  it("merges roles and drops keys the code no longer knows", () => {
    const set = permissionSet(["challans.view", "challans.view", "old.key"]);
    expect([...set]).toEqual(["challans.view"]);
  });
});

describe("role editor model (Settings → Roles)", () => {
  it("groups every permission under exactly one sidebar module", () => {
    const grouped = PERMISSION_GROUPS.flatMap((g) => g.keys);
    expect([...grouped].sort()).toEqual([...PERMISSIONS].sort());
    expect(new Set(grouped).size).toBe(grouped.length);
    expect(PERMISSION_GROUPS.map((g) => g.module)).toEqual([
      "trips",
      "challans",
      "parties",
      "expenses",
      "salary",
      "gst",
      "reports",
      "settings",
    ]);
  });

  it("each default role already holds what its actions need", () => {
    for (const role of SYSTEM_ROLES) {
      const keys = [...DEFAULT_ROLE_PERMISSIONS[role]];
      expect([...completeGrant(keys)].sort(), role).toEqual([...keys].sort());
    }
  });

  it("adds the View an action's screens need", () => {
    expect(completeGrant(["trips.deliver"])).toEqual(["trips.view", "trips.deliver"]);
    expect(completeGrant(["payments.record"])).toEqual(["parties.view", "payments.record"]);
    expect(completeGrant(["advances.cancel"])).toEqual(["advances.record", "advances.cancel"]);
  });

  it("never reveals salaries to someone who only gives advances", () => {
    expect(completeGrant(["advances.record"])).toEqual(["advances.record"]);
  });

  it("keeps managing logins and roles with the admin", () => {
    expect([...ADMIN_ONLY]).toEqual(["users.manage"]);
    expect(isGrantable("users.manage")).toBe(false);
    expect(isGrantable("trips.deliver")).toBe(true);
  });
});

describe("password", () => {
  it("verifies its own hash and rejects others", async () => {
    const stored = await hashPassword("kadodara");
    expect(stored.startsWith("scrypt$")).toBe(true);
    expect(await verifyPassword("kadodara", stored)).toBe(true);
    expect(await verifyPassword("Kadodara", stored)).toBe(false);
    expect(await verifyPassword("kadodara", "garbage")).toBe(false);
  });
});

describe("role editor labels", () => {
  it("every permission and module has a label in both languages", async () => {
    const { en } = await import("@/content/strings.en");
    const { hi } = await import("@/content/strings.hi");
    const { PERMISSION_MODULES } = await import("@/lib/access");
    for (const lang of [en, hi]) {
      expect(Object.keys(lang.rolesEditor.keys).sort()).toEqual([...PERMISSIONS].sort());
      expect(Object.keys(lang.rolesEditor.modules).sort()).toEqual([...PERMISSION_MODULES].sort());
    }
  });
});
