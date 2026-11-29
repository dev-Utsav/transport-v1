"use server";

import { eq } from "drizzle-orm";
import { redirect, RedirectType } from "next/navigation";

import {
  PERMISSIONS,
  completeGrant,
  isGrantable,
  isPermission,
  type Permission,
} from "@/lib/access";
import { formValues, zf } from "@/lib/form";
import type { FormState } from "@/lib/form";
import { logChange } from "@/server/audit";
import { assertCan } from "@/server/auth";
import { getRealDb } from "@/server/db";
import { rolePermissions, roles } from "@/server/db/schema";
import { guardForm, refreshDesk } from "@/server/guard";

const refused = (field: "roleId" | "permission", values: Record<string, string>): FormState => ({
  ok: false,
  errors: { [field]: "invalid" },
  values,
});

/**
 * Settings → Roles (`users.manage`, the admin): what one role may do. Rules:
 * - the Admin role always holds everything and is never edited here;
 * - `users.manage` stays with the admin (lib/access.ts ADMIN_ONLY); asking for it is refused,
 *   never silently dropped, so a crafted form can't look like it worked;
 * - every action is stored with the View its screens need (completeGrant).
 * The person's next request already uses the new set: getActor reads it on every request.
 */
export async function saveRolePermissions(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  return guardForm(formData, async () => {
    await assertCan("users.manage");
    const values = formValues(formData);
    const id = zf.id.safeParse(formData.get("roleId"));
    if (!id.success) return refused("roleId", values);

    const asked = formData.getAll("permission");
    const keys: Permission[] = [];
    for (const raw of asked) {
      if (typeof raw !== "string" || !isPermission(raw) || !isGrantable(raw)) {
        return refused("permission", values);
      }
      keys.push(raw);
    }
    const next = completeGrant(keys);

    const db = await getRealDb();
    const saved = await db.transaction(async (tx) => {
      // Locks the role so two admins saving at once can't interleave their rows.
      const [role] = await tx
        .select({ id: roles.id, key: roles.key, isActive: roles.isActive })
        .from(roles)
        .where(eq(roles.id, id.data))
        .for("update");
      if (!role || !role.isActive || role.key === "admin") return false;
      const held = await tx
        .select({ key: rolePermissions.permissionKey })
        .from(rolePermissions)
        .where(eq(rolePermissions.roleId, role.id));
      const heldKeys = new Set(held.map((r) => r.key));
      const before = PERMISSIONS.filter((p) => heldKeys.has(p));
      await tx.delete(rolePermissions).where(eq(rolePermissions.roleId, role.id));
      if (next.length > 0) {
        await tx
          .insert(rolePermissions)
          .values(next.map((permissionKey) => ({ roleId: role.id, permissionKey })));
      }
      await logChange(tx, "role", role.id, "update", { permissions: before }, { permissions: next });
      return true;
    });
    if (!saved) return refused("roleId", values);
    refreshDesk();
    redirect(`/settings/roles/${id.data}?saved=1`, RedirectType.replace);
  });
}
