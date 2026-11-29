import type { Metadata } from "next";
import { notFound } from "next/navigation";

import {
  PermissionFieldset,
  type PermissionGroupView,
} from "@/components/domain/PermissionFieldset";
import { Saved } from "@/components/domain/Saved";
import { RoleForm } from "@/components/forms/RoleForm";
import { PageHead } from "@/components/ui/PageHead";
import { PERMISSION_GROUPS, isGrantable, isSystemRole } from "@/lib/access";
import { requireAccess } from "@/server/auth";
import { getT } from "@/server/lang";
import { getRole } from "@/server/queries/roles";

export const metadata: Metadata = { title: "Role" };

/**
 * Settings → Roles → one role: its permissions by sidebar module. The Admin role is shown, not
 * edited (it always holds everything; the server refuses a change too).
 */
export default async function RolePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ saved?: string }>;
}) {
  await requireAccess("users.manage");
  const [{ id }, { saved }, t] = await Promise.all([params, searchParams, getT()]);
  const role = await getRole(Number(id));
  if (!role || !role.isActive) notFound();
  const r = t.rolesEditor;
  const isAdmin = role.key === "admin";
  const groups: PermissionGroupView[] = PERMISSION_GROUPS.map((g) => ({
    module: g.module,
    label: r.modules[g.module],
    // Admin-only keys are never offered to another role.
    keys: g.keys
      .filter((k) => isAdmin || isGrantable(k))
      .map((k) => ({ key: k, label: r.keys[k] })),
  })).filter((g) => g.keys.length > 0);
  const name = isSystemRole(role.key) ? t.roleNames[role.key] : role.name;
  return (
    <>
      <Saved show={saved === "1"} label={t.common.saved} />
      <PageHead back={{ href: "/settings/roles", label: r.title }} title={name} />
      {isAdmin ? (
        <div className="grid max-w-3xl gap-6">
          <p className="rounded-card bg-signal-soft px-4 py-3 text-[16px] font-semibold text-ink">
            {r.adminLocked}
          </p>
          {groups.map((g) => (
            <PermissionFieldset key={g.module} group={g}>
              {g.keys.map((k) => (
                <p
                  key={k.key}
                  className="flex min-h-12 items-start gap-3 rounded-field bg-card px-4 py-3 ring-1 ring-rule"
                >
                  <span aria-hidden="true" className="mt-0.5 font-bold text-ink-2">
                    ✓
                  </span>
                  <span className="text-[16px] leading-snug">{k.label}</span>
                </p>
              ))}
            </PermissionFieldset>
          ))}
        </div>
      ) : (
        <RoleForm
          t={{ common: t.common, rolesEditor: r }}
          roleId={role.id}
          groups={groups}
          held={role.permissions}
        />
      )}
    </>
  );
}
