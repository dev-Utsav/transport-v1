import type { Metadata } from "next";

import { PageHead } from "@/components/ui/PageHead";
import { Empty, RowLink, RowList } from "@/components/ui/Rows";
import { fill } from "@/content/strings";
import { isSystemRole } from "@/lib/access";
import { requireAccess } from "@/server/auth";
import { getT } from "@/server/lang";
import { listRoles } from "@/server/queries/roles";

export const metadata: Metadata = { title: "Roles" };

/** Settings → Roles: every role, how much it may do and how many people hold it. */
export default async function RolesPage() {
  await requireAccess("users.manage");
  const [t, rows] = await Promise.all([getT(), listRoles()]);
  const r = t.rolesEditor;
  return (
    <>
      <PageHead
        back={{ href: "/settings", label: t.settings.title }}
        title={r.title}
        sub={r.help}
      />
      {rows.length ? (
        <RowList className="max-w-2xl">
          {rows.map((role) => (
            <RowLink
              key={role.id}
              href={`/settings/roles/${role.id}`}
              title={isSystemRole(role.key) ? t.roleNames[role.key] : role.name}
              meta={`${
                role.key === "admin"
                  ? r.everything
                  : fill(r.permissionCount, { n: role.permissionCount })
              } · ${fill(r.people, { n: role.userCount })}`}
            />
          ))}
        </RowList>
      ) : (
        <Empty>{t.common.nothing}</Empty>
      )}
    </>
  );
}
