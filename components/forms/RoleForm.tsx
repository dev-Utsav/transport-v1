"use client";

import {
  PermissionFieldset,
  type PermissionGroupView,
} from "@/components/domain/PermissionFieldset";
import { FormError } from "@/components/forms/FormError";
import { useForm } from "@/components/forms/useForm";
import { SubmitButton } from "@/components/ui/SubmitButton";
import type { Strings } from "@/content/strings";
import { saveRolePermissions } from "@/server/actions/roles";

/**
 * One role's permissions as checkboxes, a fieldset per sidebar module. Plain form: works without
 * JS. The server stores each action with the View its screens need, and refuses Admin-only keys.
 */
export function RoleForm({
  t,
  roleId,
  groups,
  held,
}: {
  t: Pick<Strings, "common" | "rolesEditor">;
  roleId: number;
  groups: PermissionGroupView[];
  held: string[];
}) {
  const { state, formAction, e } = useForm(saveRolePermissions, {});
  const r = t.rolesEditor;
  const has = new Set(held);
  const error = e("permission") ? r.errPermission : e("roleId") ? r.errRole : null;
  return (
    <form action={formAction} className="grid max-w-3xl gap-6">
      <FormError state={state} c={t.common} />
      <input type="hidden" name="roleId" value={roleId} />
      {error ? (
        <p role="alert" className="text-[15px] font-semibold text-due">
          {error}
        </p>
      ) : null}
      <p className="text-[15px] text-ink-2">{r.saveHelp}</p>
      {groups.map((g) => (
        <PermissionFieldset key={g.module} group={g}>
          {g.keys.map((k) => (
            <label
              key={k.key}
              className="flex min-h-12 cursor-pointer items-start gap-3 rounded-field bg-card px-4 py-3 ring-1 ring-rule-strong has-checked:bg-signal-soft has-checked:ring-2 has-checked:ring-signal"
            >
              <input
                type="checkbox"
                name="permission"
                value={k.key}
                defaultChecked={has.has(k.key)}
                data-permission={k.key}
                className="mt-1 size-5 shrink-0 accent-signal"
              />
              <span className="text-[16px] leading-snug font-semibold">{k.label}</span>
            </label>
          ))}
        </PermissionFieldset>
      ))}
      <p className="text-[14px] text-ink-2">{r.adminOnlyNote}</p>
      <SubmitButton
        label={t.common.save}
        pendingLabel={t.common.saving}
        className="w-full sm:w-auto"
      />
    </form>
  );
}
