# Role permissions editor (Settings → Roles)

**Date:** 2026-11-29 · **Status:** draft, awaiting Utsav's approval

## Why

Today each role's permissions are fixed defaults in code (`lib/access.ts`). Utsav wants the admin to decide what Office, Driver and Helper may do, module by module, and to see a grant or revoke take effect straight away.

## Decided (Utsav)

- Permissions are set **per role**, not per person.
- **Approach A:** the screen groups the existing permission keys by sidebar module, with one plain-language checkbox per key.
- The screen lives in the **Settings page**, for the admin.

## Approaches considered

- **A (picked):** group the 29 existing keys by module. Same keys, so no migration, and the existing checks (`requireAccess`, `assertCan`, `apiDenied`) stay as they are. Flow steps (load, left/arrived, deliver) stay separate boxes.
- **B:** rename the keys into a strict module × view/create/edit/delete pattern. That means rewriting every check plus a live data migration, and it loses the flow steps (deliver without edit).
- **C:** a uniform grid where each cell switches on a bundle of keys. Bundles take away the fine control the admin wants (e.g. a driver who may deliver but not edit trips).

## Design

**Where:** Settings → Users section → new row "Roles and permissions" → `/settings/roles` (the list of roles) → `/settings/roles/[id]` (one role's checkboxes). Guarded by `users.manage`, which only Admin holds by default.

**Module groups** (a new `PERMISSION_GROUPS` in `lib/access.ts`, sidebar order):

| Module | Boxes |
|---|---|
| Trips | View · See all trips (off = only their own) · Create / edit / correct status · Load parcels · Mark left / arrived / close · Deliver + collect To-Pay |
| Challans | View · Book · Edit · Cancel |
| Parties | View · Add / edit · Record payment · Cancel payment |
| Expenses | View · Record · Cancel |
| Salary | View · Run salary · Give advance · Cancel advance |
| GST | View |
| Reports | View · Download (CSV) |
| Settings | Trucks, drivers, staff · Business settings · Download backup · Change history |

- Home has no box of its own: it shows each part based on the boxes above.
- A unit test fails if a key in `PERMISSIONS` is missing from the groups, or appears twice.

**Rules:**
- The **Admin role** is shown read-only ("always everything") and the server refuses to change it, so nobody can lock the desk out.
- `users.manage` (users and roles) is **not offered** for other roles. A role holding it could raise its own access and get around "always at least one active admin". *(My call.)*
- Ticking Create, Edit, Cancel or any other action in a module also saves that module's View, so a role never holds an action it can't see. The server enforces this too.
- Only existing roles are edited. Adding or renaming roles is out of scope.

**Save:** one form for the whole role, which works without JS (plain checkboxes, `useForm`). The action `saveRolePermissions`:
- checks `assertCan("users.manage")`;
- validates with Zod (role id; keys must be in `PERMISSIONS`; not the admin role; no `users.manage`);
- in one transaction, replaces that role's `role_permissions` rows and writes `logChange(tx, "role", id, "update", {before keys}, {after keys})`;
- then calls `refreshDesk()` and redirects back with "Saved".

**Takes effect immediately:** `getActor` already reads permissions from the database on every request (no copy in the cookie). The person's next tap or page load uses the new permissions, without signing out. Controls already on an open screen stay until they move, but the server refuses the action. An integrated test proves it: revoke → that user's next request is refused.

**Startup sync is unchanged:** `ensureAccessCatalog` never overwrites existing roles, so the admin's edits survive deploys. A brand-new permission is still given only to Admin; the admin then ticks it for other roles.

**Labels:** every box, module and help line in `content/strings.en.ts` and `strings.hi.ts`. My Hindi wording goes in as an open point for the client to check.

## Tests

- **Unit:** groups cover every key exactly once.
- **Integrated:**
  - a save writes the rows plus the audit entry;
  - View is added with an action;
  - refused: the admin role, `users.manage`, an unknown key, a non-admin user;
  - a revoke takes effect on the next request.
- **E2E:** the new screens in `screens.spec.ts` (390/1440, en/hi). An admin unticks the Driver's "Deliver" and ramesh's deliver control is gone on his next load; then it's restored.

## Left to the builder

Exact copy, the layout of the boxes within a module row (columns where they line up, wrapping on a phone), and the role list's meta line (e.g. "12 of 28 permissions · 3 users").
