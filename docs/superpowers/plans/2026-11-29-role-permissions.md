# Role permissions editor Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The admin edits what Office, Driver and Helper may do (Settings → Roles), grouped by sidebar module. A change applies on the person's next request, and no permission combination can open a screen, action, API or piece of data it doesn't grant.

**Architecture:** The existing 29 keys stay as they are. `lib/access.ts` gains the module grouping, each key's required View, and the list of keys that can be granted. A new `saveRolePermissions` action replaces a role's `role_permissions` rows in one audited transaction. `getActor` already reads permissions on every request, so nothing is cached. Security is proven by permission-by-permission matrices: every server action (integrated) and every URL/API (E2E), each tried with a role holding exactly one permission.

**Tech Stack:** Next.js 16 App Router, Drizzle, Zod 4, Vitest (unit + integrated, PGlite), Playwright.

**Spec:** `docs/superpowers/specs/2026-11-29-role-permissions-design.md`

## Global Constraints

- No migration: the tables `roles`, `role_permissions` and `permissions` already exist.
- The Admin role can't be edited (the server refuses); `users.manage` can't be granted to another role.
- Pages: `requireAccess("users.manage")`. Action: `assertCan("users.manage")` + Zod + transaction + `logChange(tx, "role", id, "update", before, after)` + `refreshDesk()` + `redirect()`.
- Forms work without JS; every label in `content/strings.en.ts` and `strings.hi.ts` (same keys); files under ~250 lines; no `as` / `any`.
- A role never stores an action without the View it needs (`PERMISSION_REQUIRES`); the server adds it.

**Correction to the spec:** "an action ticks its module's View" becomes "an action ticks the View its screens need". `advances.record` doesn't need `salary.view`; Office gives advances without seeing salaries. A blanket module rule would have leaked every salary to Office.

**Found while planning (fixed in Task 2):** the change history on challan, expense and party pages ignores `audit.view` (checked nowhere), so Office, and a Helper with `challans.view`, see who changed what, with before/after values.

## Review Focus

1. A role holding one permission opens a URL its permission doesn't grant → expect 404 (pages) or 403 (API). Task 5 matrix.
2. A crafted POST to a server action without the permission → refused, nothing written. Task 3 action matrix.
3. Someone without `users.manage` posts `saveRolePermissions`, or targets the Admin role, or smuggles in `users.manage` → refused, rows unchanged. Task 3.
4. A revoked permission is still honoured on the next request (stale cache) → refused at once. Task 3 (integrated) + Task 5 (E2E: ramesh loses Deliver).
5. A page an allowed role can open links to a screen that role can't open (reveals a hidden module) → no such link. Task 5 link check.

---

### Task 1: Access model (groups, requirements, grantable)

**Files:** Modify `lib/access.ts`. Test `tests/unit/access.test.ts`.

**Produces:**
- `PERMISSION_GROUPS: readonly { module: PermissionModule; keys: readonly Permission[] }[]`, where `PermissionModule = "trips" | "challans" | "parties" | "expenses" | "salary" | "gst" | "reports" | "settings"`, in that order; keys as in the spec table, plus `users.manage` under settings.
- `PERMISSION_REQUIRES: Partial<Record<Permission, Permission>>`:
  - `challans.book/edit/cancel` → `challans.view`
  - `trips.all/manage/load/advance/deliver` → `trips.view`
  - `parties.manage`, `payments.record`, `payments.cancel` → `parties.view`
  - `expenses.record/cancel` → `expenses.view`
  - `salary.manage` → `salary.view`
  - `advances.cancel` → `advances.record`
  - `reports.export` → `reports.view`
- `ADMIN_ONLY: readonly Permission[] = ["users.manage"]`
- `isGrantable(p: Permission): boolean`
- `completeGrant(keys: readonly Permission[]): Permission[]`: the keys plus what they require, de-duplicated, in `PERMISSIONS` order.

- [ ] **Step 1:** tests:
  - every key in `PERMISSIONS` appears in exactly one group;
  - every default role equals `completeGrant` of itself (defaults already satisfy the requirements);
  - `completeGrant(["trips.deliver"])` equals `["trips.view","trips.deliver"]`;
  - `completeGrant(["advances.record"])` does not contain `salary.view`;
  - `isGrantable("users.manage") === false`.
- [ ] **Step 2:** run `pnpm vitest run --project unit tests/unit/access.test.ts`; expect FAIL (not exported).
- [ ] **Step 3:** implement. **Step 4:** run again; expect PASS.

### Task 2: Change history only with `audit.view`

**Files:** Modify `app/(desk)/challans/[id]/page.tsx`, `app/(desk)/expenses/[id]/page.tsx`, `app/(desk)/vendors/[id]/page.tsx`. Test: `tests/end-to-end/roles.spec.ts`.

- [ ] Load `historyOf(...)` only when `can(actor, "audit.view")` (use `[]` otherwise, so no query is made), and render `<History>` only then.
- [ ] E2E test "change history is admin-only by default": neha opens a challan and sees no "Change history" heading; admin sees it. Write it first, see it fail, then fix.

### Task 3: Role queries + `saveRolePermissions`, with the security matrices

**Files:**
- Create `server/queries/roles.ts`, `server/actions/roles.ts`.
- Modify `tests/fixtures/factories.ts` and `lib/types.ts` (if the audit entity list is typed there).
- Tests: create `tests/integrated/roles.test.ts`, `tests/integrated/action-access.test.ts`.

**Produces:**
- `listRoles(): Promise<{ id; key: string | null; name; isSystem; isActive; permissionCount: number; userCount: number }[]>`: one query, joined subquery counts.
- `getRole(id: number): Promise<{ id; key; name; isSystem; isActive; permissions: Permission[] } | null>`.
- `saveRolePermissions(_prev: FormState, formData: FormData): Promise<FormState>`, fields `roleId` and `permission` (repeated). It refuses:
  - with `failure: "denied"` when the actor lacks `users.manage`;
  - with a field error when the role is Admin, inactive, or unknown (404 → `notFound()`);
  - when a key is unknown or not grantable.

  It stores `completeGrant(keys)` and audits `{ permissions: before }` → `{ permissions: after }`. Redirects to `/settings/roles/${id}?saved=1`.
- Fixture `signInWithPermissions(db, keys: readonly Permission[])`: creates a non-system role holding exactly those keys plus a user with it, and signs in.

- [ ] **Step 1:** `roles.test.ts`:
  - a save replaces the rows and writes one audit row;
  - `trips.deliver` alone is stored as view + deliver;
  - refused for the admin role (rows unchanged), for `users.manage` (refused, not dropped silently), for an unknown key, and as an office user (`failure: "denied"`, no rows changed, no audit);
  - **immediate effect**: driver `getActor()` has `trips.deliver`; admin revokes it; the next `getActor()` lacks it, and `assertCan("trips.deliver")` rejects with `AccessError`.
- [ ] **Step 2:** `action-access.test.ts`:
  - for every exported function in `server/actions/*.ts`, except the public set from `tests/unit/access-guards.test.ts` and the `practice` actions (`assertCan()` with no key), read the permission literals inside its `assertCan(...)`;
  - sign in with **every permission except those**, call it with an empty `FormData` (with `undefined` as prev state when it takes two parameters);
  - expect a rejection with `AccessError` reason `"denied"`, or a resolved `{ failure: "denied" }`;
  - `audit_log` row count unchanged.
  - Also with zero permissions. Assert more than 25 actions checked.
- [ ] **Step 3:** run both; expect `roles.test.ts` to FAIL. `action-access.test.ts` should already PASS (it guards the existing actions; the new action joins it in Step 4).
- [ ] **Step 4:** implement the queries and the action. **Step 5:** run `pnpm test`; expect PASS.

### Task 4: Settings → Roles screens

**Files:**
- Create `app/(desk)/settings/roles/page.tsx`, `app/(desk)/settings/roles/[id]/page.tsx`, `components/forms/RoleForm.tsx`.
- Modify `app/(desk)/settings/page.tsx` (a row in the Users section, shown when `users.manage`), `content/strings.en.ts` and `content/strings.hi.ts` (a `roles` group: title, help, module names, one label per permission key, "Admin always has every permission", "Saved", "Needs …" hint), `tests/end-to-end/access-matrix.spec.ts` (PAGES: `/settings/roles` and `/settings/roles/\d+` → `users.manage`; LISTS adds `/settings/roles`), `tests/end-to-end/screens.spec.ts`.

- [ ] List: `Rows` of roles, meta "{n} permissions · {m} logins". Admin row shows "Every permission".
- [ ] Role page: `FlowBar` isn't used (Settings is office work). `PageHead`, then one fieldset per group with checkbox `Choice`-style rows (≥ 44 px), `name="permission" value={key}`, `defaultChecked`, then a Save button.
  - Admin role: the same list, disabled, plus a notice; no form action.
  - `users.manage` is never rendered as a checkbox.
  - Unchecking View while an action is checked: the server adds View back, and the help line says so.
- [ ] Tests: `screens.spec.ts` opens both screens at 390/1440 in en/hi without overflow. `access-matrix.spec.ts` updated.

### Task 5: Permission-by-permission E2E matrix

**Files:** Create `tests/end-to-end/permission-matrix.spec.ts`. Modify `playwright.config.ts`: new project `permissions`, `dependencies: ["phone", "desktop"]`, `testMatch: /permission-matrix/`; exclude that file from phone/desktop.

The setup runs as admin with JS off. Each run takes exactly one grantable key P and does:
1. Saves the **Helper** role on `/settings/roles/{helperId}` with only P (stored as `completeGrant([P])`).
2. Signs in as kishan in a fresh context.
3. For every URL from `access-matrix.spec.ts`'s PAGES, LISTS details and APIS (export the tables from there):
   - expects 200 exactly when the route's `anyOf` meets `completeGrant([P])`;
   - otherwise expects 404 (page) or 403 (API).
4. On each page that returns 200, collects `a[href^="/"]` and asserts each href's route is allowed for that grant.

Also:
- **Revoke is immediate:** ramesh has the Deliver button on an arrived trip; admin unticks Driver → "Deliver"; ramesh's next load has no Deliver button, and a POST of the deliver form is refused. Then the driver defaults are restored.
- Teardown: restore the Helper defaults.

- [ ] Write the spec. Run `pnpm test:e2e` and fix every real failure in the app (not the test), each fix with its test. Expected: all pass.

### Task 6: Finish

- [ ] `pnpm check` green, `pnpm test:e2e` green.
- [ ] Look at Settings → Roles at 390/1440, en/hi, JS off.
- [ ] Add the PROGRESS entry: what was built, the history leak, the spec correction, open points (Hindi labels for the client, adding roles later).
- [ ] Commit on `feat/role-permissions`.
