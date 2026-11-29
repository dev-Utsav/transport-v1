import "server-only";

import { asc, desc, eq, sql } from "drizzle-orm";

import { PERMISSIONS, isPermission, type Permission } from "@/lib/access";
import { getRealDb } from "@/server/db";
import { rolePermissions, roles, userRoles, users } from "@/server/db/schema";
import { countInt } from "@/server/queries/sql";

/**
 * Settings → Roles. Logins and roles always live in the real database (also on the practice
 * desk). One query: each role with how many permissions it holds and how many active logins.
 */
export async function listRoles() {
  const db = await getRealDb();
  const perms = db
    .select({ roleId: rolePermissions.roleId, n: countInt().as("perm_n") })
    .from(rolePermissions)
    .groupBy(rolePermissions.roleId)
    .as("perms");
  const people = db
    .select({ roleId: userRoles.roleId, n: countInt().as("user_n") })
    .from(userRoles)
    .innerJoin(users, eq(users.id, userRoles.userId))
    .where(eq(users.isActive, true))
    .groupBy(userRoles.roleId)
    .as("people");
  return db
    .select({
      id: roles.id,
      key: roles.key,
      name: roles.name,
      isSystem: roles.isSystem,
      isActive: roles.isActive,
      permissionCount: sql<number>`coalesce(${perms.n}, 0)`.mapWith(Number),
      userCount: sql<number>`coalesce(${people.n}, 0)`.mapWith(Number),
    })
    .from(roles)
    .leftJoin(perms, eq(perms.roleId, roles.id))
    .leftJoin(people, eq(people.roleId, roles.id))
    .where(eq(roles.isActive, true))
    .orderBy(desc(roles.isSystem), asc(roles.id))
    .limit(50);
}

/** One role and its permissions (in PERMISSIONS order, unknown keys dropped); null if missing. */
export async function getRole(id: number) {
  if (!Number.isSafeInteger(id) || id <= 0) return null;
  const db = await getRealDb();
  const rows = await db
    .select({ role: roles, key: rolePermissions.permissionKey })
    .from(roles)
    .leftJoin(rolePermissions, eq(rolePermissions.roleId, roles.id))
    .where(eq(roles.id, id));
  const role = rows[0]?.role;
  if (!role) return null;
  const held = new Set(rows.flatMap((r) => (r.key && isPermission(r.key) ? [r.key] : [])));
  const permissions: Permission[] = PERMISSIONS.filter((p) => held.has(p));
  return {
    id: role.id,
    key: role.key,
    name: role.name,
    isSystem: role.isSystem,
    isActive: role.isActive,
    permissions,
  };
}
