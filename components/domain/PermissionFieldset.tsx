import type { ReactNode } from "react";

export type PermissionGroupView = {
  module: string;
  label: string;
  keys: { key: string; label: string }[];
};

/** One sidebar module's permissions (Settings → Roles): a legend and its rows, two columns wide. */
export function PermissionFieldset({
  group,
  children,
}: {
  group: PermissionGroupView;
  children: ReactNode;
}) {
  return (
    <fieldset className="grid min-w-0 gap-2" data-module={group.module}>
      <legend className="mb-2 text-[17px] font-semibold text-ink">{group.label}</legend>
      <div className="grid gap-2 sm:grid-cols-2">{children}</div>
    </fieldset>
  );
}
