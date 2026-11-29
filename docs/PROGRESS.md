# Transport Desk: progress log

Newest entry at the top. Rules: `../CLAUDE.md`. Client brief: `Transport Management System Feature Document.docx` (this folder).

## 2026-11-29: the guided tour and practice desk are the admin's (branch `feat/tour-admin-only`)

- **Asked (Utsav):** the tour showed in Settings for every login, but it walks every module (booking, loading, delivery, collecting), which other roles may not hold. Keep it for the admin.
- **Gate:** `users.manage`, which only the Admin role can hold (`ADMIN_ONLY`, never grantable in Settings → Roles), so "admin" means the same thing everywhere.
  - Server: `startPractice` and `resetPractice` now `assertCan("users.manage")`. A crafted post from any other role is refused and logged. `leavePractice` stays open to everyone, so nobody is stuck on sample data.
  - Hidden for others: the tour card on Settings and More, the first-run checklist on Home (business setup plus the tour, all admin work), "Start again" in the practice banner, and the tour overlay. That last one covers someone still holding an old practice cookie, which expires in 12 h.
- **Tests:**
  - `practice.test.ts`: office, driver and helper are refused open and reset, with no cookie set. A role with every permission except `users.manage` is refused too. Both failed before the fix.
  - `action-access.test.ts` now includes the two actions automatically.
  - `roles.spec.ts`: only admin sees "Take the tour" in Settings.
- **Checks:** `pnpm check` green (283). E2E roles, practice and tour: 29 passed. The first run had the known phone tour flake (practice spec); the rerun was clean.

## 2026-11-29: "← Back" after giving advances went to the wrong screen (branch `feat/role-permissions`)

- **Seen (Utsav):** giving an advance, then another, then "← Back": it went to the previous advance screen instead of the main one.
- **Reproduced (browser):** Salary → a person → Give advance → save (back on the person) → again → Back said "Advances" and stayed on the same person. The trail itself was right (previous = Salary). Two faults in `BackLink`:
  1. It read the trail while the new page rendered, before `NavTrail` recorded that page, and never re-read it, so it showed the screen one step older.
  2. It called `router.back()`, assuming browser history matches the trail. Each save replaces the advance form with the person's page, so history held that page three times and Back landed on a copy of the same page.
- **Fix:** `BackLink` opens the trail's previous screen by its address (`router.push`, with its query: the month or filter kept). Its label subscribes to trail changes (`subscribeTrail`, a window event from `recordVisit`). The quick-entry advances screen was already right; it's covered too.
- **Same bug on other screens (Utsav asked to check all):** `tests/end-to-end/back-link.spec.ts` now saves twice, then presses Back, in 10 flows. On the old `BackLink`, 8 failed:
  - Salary → person → Give advance (Back said "Advances");
  - Parties → party → Record payment, and → Edit (both said the party itself);
  - Challans → challan → Edit; Trips → trip → Edit; Salary → person → Edit staff;
  - Settings → Users → user (said "Admin"); Settings → Trucks → edit (said "Trucks").
  - Already right: quick advances, Settings → Roles → role (saves on the same screen). List screens (Expenses, Challans…) have no Back link, so nothing to check there.
  - With the fix: all 10 pass on phone and desktop.
- `BackLink` carries `data-back` (a test hook).
- **Checks:** `pnpm check` green (277). Full E2E 233 passed, 1 failed: `tour.spec.ts` "paused … on Resume the tour follows the screen" on phone (tour stayed on "receiver", expected "next1"). It passed in 2 of 2 repeats of the tour spec on phone, and a different tour test flaked on phone earlier today. **Open:** a timing flake in the tour on phone, to fix separately (not related to Back).
- **Note:** while reproducing, a local server shared `.data/e2e` with a running E2E suite. That run was stopped and redone clean: never point a second server at `.data/e2e` while `pnpm test:e2e` runs.

## 2026-11-29: Settings for everyone, with Change password (branch `feat/role-permissions`)

- **Asked (Utsav):** every person has a Change password section in Settings, whatever their role.
- **Before:** `/settings` needed one of `settings.manage`, `masters.manage`, `users.manage` or `backup.download`, so drivers and helpers got 404, and the menu hid it. Change password was only in More as "Account".
- **Now:**
  - `/settings` opens for everyone signed in, with language, the tour and Change password.
  - Each office section shows only with its permission: business details (`settings.manage`, whose data is now loaded only then), trucks and drivers, users and roles, backup.
  - Settings is in the sidebar and in More for everyone. More's separate "Account" item is gone (it was the same link).
- **Tests:** `roles.spec.ts` "everyone has Settings with Change password, and only their own sections" (admin, neha, ramesh, kishan: 200, link visible and working; driver and helper see no office section or `/settings/*` link). The access table now lists `/settings` as open to all; the permission matrix checks it per permission.
- The E2E sign-in helpers (`access-table.ts`, `roles.spec.ts`) wait out the app's 5-a-minute sign-in limit once instead of failing on it: the suite signs the same demo logins in more often now.

## 2026-11-29: the change history becomes a security record (branch `feat/role-permissions`)

- **Asked (Utsav):** improve `audit_log`: request details, proper before/after. Plan: `docs/superpowers/plans/2026-11-29-audit-log.md`.
- **Found:** the 42 `logChange` calls each picked their own shape. A user edit logged the new roles but not the old ones; a cancelled payment had no "before"; secrets stayed out only because each call happened to pick safe fields. Sign-ins and refused attempts weren't recorded. Nothing stopped an edit or delete of history rows.
- **Built:**
  - **Only what changed** (`lib/audit-diff.ts`, used by `logChange`):
    - `{field: old}` / `{field: new}`; a new record whole, a cancelled one as it was.
    - Always removed: `passwordHash`, `sessionVersion`, `data` (photo bytes); also `createdAt`. Dates as text, other bytes as `[binary]`.
    - Call sites unchanged. The History panel reads diffs and old full rows alike.
  - **Where from:** new columns `ip` (first `x-forwarded-for` hop), `user_agent` (200 chars), `request_id` (`x-vercel-id`, matches the Vercel log), `desk` (real / practice). Read in `server/request-context.ts`.
  - **Security events** (`server/security-log.ts`), always in the real database, never failing the request:
    - `login`, `login_failed` (the name tried and why: unknown login, wrong password, switched off, too many; never the password), `logout`;
    - `denied` from `requireAccess` (page), `assertCan` (action), `apiDenied` (API), and the row checks via the new `refuse(actor, info)`.
    - Refusals raised inside a transaction are written just after it rolls back (`logSecurityLater` + `waitUntil`): on PGlite, waiting inside would never finish.
  - **Append-only:** migration `drizzle/0003_audit_context.sql` (additive). A trigger refuses UPDATE / DELETE / TRUNCATE on `audit_log`, except the practice desk's reset, which sets `transport.audit_purge = 'practice'` for its own transaction (`resetSample`).
  - **Fixed calls:** a user edit now records the roles before and after; a payment cancelled with its challan records `isCancelled: false` before.
- **Tests:**
  - `tests/unit/audit-diff.test.ts` (9).
  - `tests/integrated/audit.test.ts` (7): diff + IP + desk; role change both ways; no hash; update / delete / truncate refused; practice reset still clears and the setting ends with it; failed and successful sign-in, sign-out; a refusal recorded, also one raised inside a transaction.
  - `action-access.test.ts` now also asserts each refused action records exactly one `denied` row and nothing else. `pnpm check` green (277). Full E2E: 214 passed, 0 failed (roles.spec's sign-in helper now waits out the app's 5-a-minute limit once instead of failing on it).
- **Verified on staging Postgres** (one transaction on a scratch copy of the table, rolled back; nothing left behind): the 0003 SQL runs, update / delete / truncate are refused, the practice purge deletes.
- **To deploy:** the migration runs with the production workflow (still blocked on the Vercel token, see above) or `pnpm db:migrate` by hand.
- **Open points (client):**
  - How long to keep IP and device details (personal data under the DPDP Act 2023). With an append-only table, a retention purge needs its own privileged path.
  - A screen to read sign-in history and refused attempts (Settings → Security) if the client wants it; today it's in the table and the backup.
  - Grows with refused page visits: watch the size once there are many users.

## 2026-11-29: Settings → Roles: the admin sets each role's permissions; access proven per permission (branch `feat/role-permissions`)

- **Asked (Utsav):** the admin assigns permissions per role (not per person), grouped by the sidebar modules, and a grant or revoke applies at once. "Absolute no security leakage": one role must not reach another's screens or data by URL.
- **Design:** `docs/superpowers/specs/2026-11-29-role-permissions-design.md`; plan: `docs/superpowers/plans/2026-11-29-role-permissions.md`. No migration: the existing 29 keys, grouped by module (`PERMISSION_GROUPS`, `lib/access.ts`).
- **Built:**
  - Settings → Users and roles → "Roles and permissions" (`/settings/roles`, `/settings/roles/[id]`, `users.manage`): one checkbox per permission, a fieldset per module, works without JS.
  - Admin is read-only ("always every permission"). `users.manage` is never offered and is refused if posted (`ADMIN_ONLY`).
  - `saveRolePermissions` (`server/actions/roles.ts`): locks the role row, replaces its rows and audits before/after in one transaction.
  - It stores each action with the View its screens need (`completeGrant`, `PERMISSION_REQUIRES`). Not the whole module's View: giving advances must not reveal salaries (corrects the spec).
- **Applies at once:** `getActor` already reads permissions on every request. Proven in `tests/integrated/role-permissions.test.ts` (a revoke refuses the driver's very next request, with no new cookie) and in E2E (ramesh's trips go 404 on his next load after a revoke, then back after the grant).
- **Proof, per permission (new):**
  - `tests/integrated/action-access.test.ts`: every server action is posted directly, once by a login holding every *other* permission and once by a login with none: refused, nothing written (58 actions × 2).
  - `tests/end-to-end/permission-matrix.spec.ts` (Playwright project `permissions`, runs last): for each grantable permission alone, plus two pairs, the Helper role is saved through the real screen.
    - kishan's existing session must open exactly the URLs that grant allows (404 / 403 otherwise).
    - No page he can open may link to a screen or file he can't.
  - The route table moved to `tests/end-to-end/access-table.ts` (shared with `access-matrix.spec.ts`).
- **Leaks found and fixed (each with a test that failed first):**
  - **Change history** showed to anyone who could open a challan, expense or party: `audit.view` was checked nowhere. Now `historyOf` returns nothing without it. Office no longer sees it (default: admin only).
  - **Drivers screen → salaried staff:** `toggleMaster` / `saveDriver` trusted the form's `kind` and id, so `masters.manage` could hide or rename office staff on salary. The row decides now (drivers only). `toggleMaster` also checked access only after reading the input.
  - **"Only their own trips" ignored** by `saveTrip` (edit / create for another driver), `setTripStatus`, `loadOnTrip`, `unloadFromTrip` and the trip edit page. New `inTripScope(actor, driverId)` (`server/auth.ts`). Before, every default role holding those permissions also had `trips.all`.
  - **Home:** the trucks list ignored trip scope and showed without `trips.view`. The work board counted every truck and read all party dues for everyone (`flowCounts` takes `driverId` and `withDues` now).
  - **Other modules' data on a screen:** `/trips/new?challan=` showed any challan's destination without `challans.view`; a challan page listed the trucks being loaded without `trips.load`.
  - **Controls and links shown without permission** (510 found by the matrix, 0 left):
    - party, trip and challan links; Edit / Cancel / status correction; next-step buttons (load, deliver, collect, start trip);
    - "New" buttons; CSV exports without `reports.export`; GST in Reports; GST → Settings; salary buttons;
    - the logo / Home sending someone without trips to `/trips` (`landingPath`).
- **Checks:** `pnpm check` green (261 tests). Full E2E 210 passed; the 2 failures were a phone tour flake (passes on re-run) and my new history test signing in as admin past the login rate limit (now uses the saved admin session); both pass on re-run. Role screens checked at 390 / 1440, en / hi, no overflow; the matrix saves roles with JS off.
- **Open points (client):**
  - Hindi wording of the permission labels (`rolesEditor` in `content/strings.hi.ts`).
  - The role help on Users → Edit (`roleHelp`) still describes the *default* permissions; it can be wrong after an admin edits a role.
  - Booking a challan onto a trip stays under "Book a challan" (the clerk picks any loading truck), also without trip permissions.
  - The Salary person page shows the salary form to `salary.view` without `salary.manage` (the save is refused).
  - Adding or renaming roles: later.

## 2026-11-29: Home, New challan, trips hang 300 s on live; the live desks move to node-postgres (`pg`) (branch `fix/transactions-session-errors`)

- **Seen on live (Vercel logs, Utsav):** `/`, `/challans/new`, `/trips/1`, `/challans`, `/login` → "Task timed out after 300 seconds"; the same instances logged `[db] real desk ready in 58–166 ms`. Booking a challan still worked.
- **Cause (reproduced on staging, transaction pooler 6543):** the open point from 2026-11-28. Home runs ~13 reads at once (`flowCounts`, `daySummary`, `setupState`, …) on a pool of 3; postgres.js pipelines them and Supavisor loses replies. postgres.js, 15 parallel reads, max 3: round 1 6/15, then 0/15, and the transaction after it hung too. A stuck connection blocks every later request on that instance (Fluid reuses it), so the whole desk stops. A save works because a transaction holds one connection and runs its queries one by one. Not other users' sessions: logins are cookies and hold no connection.
- **Fix:** `server/db/index.ts` uses `pg` (`drizzle-orm/node-postgres`) for both live desks. `pg` sends one query at a time per connection and queues the rest in the app. Same probe with `pg`, max 5: 15/15 ×5 rounds and 40/40 ×3, every transaction ok.
  - Real desk pool `max 5` (was 3, Utsav's call); practice stays 1 on the session pooler, `search_path` now sent as `options: -c search_path=practice` (checked on staging: honoured; the `current_schema()` hard stop stays).
  - `query_timeout` 15 s (`QUERY_TIMEOUT_MS`, `lib/db-target.ts`): measured by the client, so a lost reply fails instead of waiting 300 s. A failed read's connection is thrown away; a transaction's goes back and is closed after 5 s idle.
  - `attachDatabasePool` (@vercel/functions) replaces the hand-made `holdAwakeUntilIdle`/`HOLD_AWAKE_MS`. `pool.on("error")` logs a dropped idle connection instead of crashing the instance.
  - Reads stay as single statements, not wrapped in BEGIN…COMMIT: on the transaction pooler each one already is its own transaction and gives its connection back when it ends; wrapping adds two round trips and holds the connection longer. Writes run in transactions as before (§5).
  - postgres.js stays only for `scripts/migrate.ts` (session pooler, advisory lock).
- **Tests:** `tests/unit/db-target.test.ts` (pool 5, `pg` driver + `query_timeout`, `attachDatabasePool`; fail on the old code). `pnpm check` green (177).
- **Verified on staging with the production build on `pg`** (local `next start`, no `.env` file loaded, transaction pooler): 5 bursts of 8 pages at once (`/`, `/challans/new`, `/trips/1`, `/challans`, `/settings`, `/reports`, `/gst`, `/vendors`) all 200 in 0.7–0.9 s; after 8 s and 20 s idle 200 in ~1 s; a no-JS challan booking in ~1 s; practice desk opens and serves pages.
- **Local note:** after `pnpm add` the build failed on `/_global-error` (`useContext` of null) and later vitest failed in every `describe` (stale `node_modules/.vitest-cache`). `pnpm install --frozen-lockfile` and deleting the cache fixed both; same lockfile. Likely OneDrive and pnpm's links.
- **To do:** deploy, then open Home, New challan and a trip on several phones at once; filter the Vercel logs for `timed out` and `[db]`.

## 2026-11-28 (night): every save on live failed after PR #4; Change password "Something went wrong" (branch `fix/transactions-session-errors`)

- **Seen on live (Utsav):** Change password → "Something went wrong" right after PR #4 was deployed by hand.
- **Cause (reproduced on staging):** PR #4's `max_pipeline: 0` broke **every transaction**. postgres.js calls `onexecute` (which reserves the connection for `sql.begin`) only when `sent.length < max_pipeline`; with 0 that is never true, so Drizzle's `BEGIN` went out on a shared connection and postgres.js refused it: `UNSAFE_TRANSACTION: Only use sql.begin, sql.reserved or max: 1`, in about 3 s. Every write runs in a transaction: guarded forms showed "Couldn't save", Change password (unguarded) hit the error screen. Not caught because integrated tests run on PGlite, not postgres.js, and PR #4 was verified with reads only.
- **Staging matrix (5 rounds each, pool of 3):** default pipelining: transaction 5/5 ok, 15 parallel reads 0/5 (hang > 45 s); `max_pipeline: 1`: transaction 3/5, 15 parallel 0/5; `0`: transaction always fails. So pipelining can't be tuned on Supavisor's transaction mode: avoid many parallel queries instead.
- **Fix:**
  - `max_pipeline` removed (back to postgres.js's default, as before PR #4); `tests/unit/db-target.test.ts` fails if `server/db/index.ts` sets it again.
  - Backup reads every table **one after another in one read-only repeatable-read transaction** (`exportAll`): one connection, nothing to pipeline, and one consistent moment for all tables.
  - Backups always read the **real desk** (`getRealDb`), also on the practice desk; before, `exportAll`, `takeBackup`, `listBackups` and `/api/backup/[id]` used `getDb()`, so a download on the practice desk gave sample data (CLAUDE.md §7b says backups always use the real one).
  - Sign-in forms (`login`, `setupFirstAdmin`, `changePassword`) run in `guardSession` (`server/guard.ts`, shares the logging with `guardForm`): a failure comes back as the same "Couldn't save" message + reference as other forms (sign in has its own line, `login.failed`, en + hi), never the error screen.
- **Tests (each failed on the live code, pass now):** `tests/integrated/password.test.ts` (change password saves, signs out other devices, audit; refusals; live error → message + ref; sign-in failure), `tests/integrated/users.test.ts` (setup failure), `tests/integrated/backup.test.ts` (one read-only snapshot; real desk while on practice), `tests/unit/db-target.test.ts`.
- **Verified on staging with the real driver and pooler:** a write transaction (no-op `update settings set id = id`) 5/5 in about 220 ms; the snapshot read 5/5 in about 1.5 s; the app's `/api/backup` (production build) 6/6 in 1.5–1.8 s with every table. `pnpm check` green (176 tests).
- **Gap that let it through, still open:** no automated test runs postgres.js against real Postgres. Worth a small read-only smoke script against staging before each deploy (transaction + backup).
- **Still open (found, not fixed):** one-tap actions (deliver, advance trip, load / unload, cancel challan / payment / expense / advance, hide master / party, add category, set status) are not guarded: a database failure shows the error screen instead of a message. Needs a pattern for actions without form state (redirect back with a message).
- **Utsav:** the admin password was pasted in the chat: change it once this is deployed.

## 2026-11-28: Settings → Download backup timed out on live (504, 300 s) (branch `fix/db-no-pipeline-on-pooler`)

> **Superseded (same night):** the `max_pipeline: 0` fix below broke every transaction on live. See the entry above; the backup now reads in one sequential transaction instead.

- **Seen on live:** `GET /api/backup` → 504 `FUNCTION_INVOCATION_TIMEOUT`; the same request logged `[db] real desk ready in 60 ms`, so the wait was inside `exportAll()` (15 parallel reads).
- **Reproduced on staging** (Singapore, transaction pooler 6543, the live desk's postgres.js options): 15 parallel reads on 3 connections hung past 60 s, 2 runs out of 2; one at a time they took 8.6 s; with 15 connections 5.1 s. With more queries than connections postgres.js **pipelines** them, and Supavisor's transaction mode loses replies. Nothing ends the wait: the `statement_timeout` startup parameter is ignored through the pooler (seen again: a 20 s setting waited 60+ s).
- **Fix:** `max_pipeline: 0` on the transaction pooler (`maxPipeline`, `lib/db-target.ts`): one query at a time per connection, the rest wait in postgres.js. The session pooler keeps 100. postgres.js reads a present `undefined` as the value, so it is always a number; its types omit the option (`PoolOptions` in `server/db/index.ts`). Test: `tests/unit/db-target.test.ts`.
- **Verified on staging:** probe 9 of 9 runs complete (4–13 s from here); the app's `/api/backup` (production build, transaction pooler) 8 of 9 complete with every table. `pg_stat_activity` showed Postgres idle throughout: the time is in the pooler, not in queries.
- **Not explained yet:** one app run (before the diagnostics were added) waited past 120 s with the fix in. Also seen from here: `CONNECT_TIMEOUT` opening pooler connections (Singapore from India; refused cleanly within 10 s, may not apply from bom1 → Mumbai).
- **Same cause likely behind** the unexplained 300 s hangs on `/`, `/new`, `/trips/new`, `/challans/new` (2026-11-27): any screen with more than 3 reads at once. To confirm after deploy.
- **To do:** deploy, then download a backup on live and open those screens after 10 min idle; run the `alter role … statement_timeout` from 2026-11-27 (still open).
- **Backup missed the advances khata, fixed:** `exportAll` left out `staff_advances` since that table was added, so every backup so far lacks it (download a fresh one after deploy). Now in the export. `tests/integrated/backup.test.ts` fails if any schema table is missing from the backup (only `backups` and `permissions`, rebuilt from code, are left out on purpose), plus a row check for advances. No restore code exists yet; when it is written, it must read `staffAdvances` too.

## 2026-11-27 (night): the guided tour follows the screen (Utsav's tour/ screenshots)

### What was wrong (reproduced locally, all of it)

- Any pick moved the tour on: "Who pays?" said To-Pay, Paid counted, and Paid needs "Received by", which the tour never asks. Same with "+ New party" (name) and GST (rate).
- A tap moved the tour on, not its result: the form refused Next / the server refused Save, the form went back to Freight, the tour waited on "Save" (no such button), then "Skip this step".
- The form let required answers through: the Who pays / Received by radios, the new-party name, the GST rate had no `required`; packages 0 and freight 0 passed the form and failed on the server.
- **A refused save cleared every `<select>`** (sender, receiver, trip, and the pickers on the expense, payment, trip, advance and user forms): React resets the form after its action and a select went back to its first-render value. Not tour-only.
- Tour Back moved only the tour, not the form panel; the target was hidden; Back could be pressed forever, also past saved steps.
- When the form refused Next, the field to fix stayed dimmed and couldn't be tapped.
- "Load more parcels" only noticed a tick on the first parcel; "Load them" moved on before the load landed.

### Fix (Utsav chose: fixed path, no Back after a save)

- `lib/tour.ts`: steps declare `form` (panel), `value` (To-Pay, Delhi), `until` (`reset` for Load them, `gone` for Deliver), `checkpoint` (no Back). Pure rules with unit tests: `accepts`, `stepShows`, `resolvePending`, `syncToPage`, `canGoBack`.
- `components/tour/`: `TourOverlay` keeps tour and screen in step (a tap's step moves on when its result shows; drift → the step matching the screen, 400 ms for a panel change, 2.5 s for a missing target; nothing matches → "Take me there"). `TourBubble` (spotlight, listeners, the refused field lit instead of the button until filled), `TourControls`, `tourDom`. "Skip this step" is gone; new hints: wrong choice, fix first, waiting, stuck (en + hi).
- Tour Back opens the form panel of the step (`td-tour-form-step` event, `ChallanForm` listens).
- `ChallanForm`: required radios (`Choice required`), GST rate, new-party name; packages ≥ 1 and freight > 0 patterns like the server. `SelectInput` remounts when its starting value changes, so a refused save keeps every picked option. Load panel hook on the whole list.
- Copy: sender / receiver "from the list"; typing steps say "then tap Next here".

### Checks

`pnpm check` green (166 tests, 18 of them the tour rules). `pnpm test:e2e` 198 passed. New `tests/end-to-end/tour.spec.ts` at 390 + 1440: full walk to Finish with no Skip; only the asked answer counts; refused Next (field lit and tappable, hint, tour stays); tour Back moves the form and carries on; pause → form Back → Resume follows; refused save → tour on the field, parties and To-Pay kept; Hindi hints fit. Screenshots looked at (phone + desktop, en + hi).

## 2026-11-27 (evening, later): Settings → Take the tour answered 500 on live

- **Seen on live:** the POST fails in 347 ms with "Something went wrong" (React #441 in the console). Locally (PGlite) the same flow works, so it is the Postgres practice path: session pooler, `practice` schema, search_path check, practice migrations, sample reset. Fails too fast for a timeout. **Cause not known yet:** no access to the Vercel logs, and a direct read of the live database was refused (rightly) in this session.
- **Handled:** `startPractice` catches a failed practice database, logs it as `[practice] could not open the practice desk: …`, and sends the person back to the screen they came from (`from` = `/`, `/more`, `/settings`, anything else → `/`) with a message (`practice.failed`, en + hi). The practice cookie is not set, so they stay on the real desk.
- Tests: `tests/integrated/practice.test.ts` (opens; failure → back with message, no cookie; unknown `from`), `tests/end-to-end/practice.spec.ts` (Take the tour → practice banner + tour → back; Practice desk twice).
- **Cause (Vercel logs, from Utsav):** `getaddrinfo ENOTFOUND db.mksgmvkvqohwbvutilob.supabase.co`. Production's `DATABASE_URL` is Supabase's **direct** host (IPv6 only; Vercel can't resolve it). The real desk was fine because it uses `DATABASE_POOL_URL`.
- **Fixed in code:** `practiceDeskTarget` (`lib/db-target.ts`) uses the pool URL's host on port 5432 (the session pooler) when `DATABASE_URL` is the direct host. Unit tests in `tests/unit/db-target.test.ts`.
- **To do in Vercel:** set Production `DATABASE_URL` to the session pooler (Supabase → Connect → Session pooler, port 5432). CI migrations (`scripts/migrate.sh`) use it too, and GitHub runners can't reach the direct host either.
- **Same logs, the hangs:** `/`, `/new`, `/trips/new`, `/challans/new` hit "Task timed out after 300 seconds" on 5 instances between 10:52 and 10:55 UTC, with no DB error. So nothing ended the waiting query: the `statement_timeout` startup parameter is **not** applied through the transaction pooler (the open point above). **To do in Supabase SQL editor:** `alter role postgres set statement_timeout = '15s'; alter role postgres set idle_in_transaction_session_timeout = '30s';` (migrations set their own 5 min for their session, so they are unaffected).

## 2026-11-27 (evening): 19 s clicks and hanging pages on live; role access matrix (on `main`)

### Slow clicks

- **Seen on live (signed-in browser):** the first request on an instance took 10–19 s now and then (`/salary` 19.5 s, `/reports/money` 10.8 s), the rest 60–180 ms. Later `/new`, `/trips/new` and `/challans/new` hung for over 40 s each, every time, for about two minutes (`/new` runs no page query, only auth + settings), then recovered. Other routes stayed fast meanwhile, so one instance (one function group) was stuck. Idle gaps of 10 s to 6 min alone did not reproduce it.
- **Likely cause:** Vercel pauses an instance between requests; postgres.js's `idle_timeout` (was 20 s) can't fire while paused, so connections stay open, the pooler drops them, and the next queries wait on dead sockets. Not confirmed from the Vercel logs yet (no access in this session).
- **Fix:** `idle_timeout` 5 s (`IDLE_CLOSE_SECONDS`, `lib/db-target.ts`), and `getDb()` keeps the request's instance awake with `after()` for `HOLD_AWAKE_MS` (6 s) after it answers, so no connection is open while paused. That is what `attachDatabasePool` (@vercel/functions) does; it doesn't support postgres.js. Test: `tests/unit/db-target.test.ts`.
- The "two requests" per click are the hover prefetch (IntentLink) and the click. Both are reads, and both waited on the same stuck instance; removing one would not have removed the wait.
- **To verify after deploy:** open `/new`, `/trips/new`, `/challans/new` after 10+ min idle; filter Vercel logs for `[db]` and timeouts.

### Role access (who sees what)

- New `tests/end-to-end/access-matrix.spec.ts`: every screen (ids found from the admin's lists) and every API route, opened by admin, neha (office), ramesh (driver), kishan (helper): opens exactly when the role's default grants allow it (page 404 / API 403 otherwise); every link each role is shown must open; signed out, everything goes to login / 401. A guard test fails if a new `page.tsx` isn't in the table.
- **Leak found and fixed:** a helper's Home showed today's money (collected by mode, spent), the overdue parties (names, amounts, phone, WhatsApp reminder), the amount to collect, and buttons to Book / parties / expenses (all 404 for them). Home now shows money only with `reports.view`, overdue parties and the Collect amount only with `parties.view`, the spent tile links to expenses only with `expenses.view`, and each work-board button only when its screen opens. Hidden sections skip their queries. `roles.spec.ts` checks the helper's Home.
- Office, driver and helper otherwise open exactly what their grants allow (no URL leak). Driver trip scope stays covered by `roles.spec.ts`.
- `playwright.config.ts`: the local E2E server blanks `VERCEL`, `VERCEL_ENV`, `VERCEL_URL`, `DATABASE_POOL_URL`. `vercel pull` writes `VERCEL=1` into `.env.production.local`, and the local server then refused its test database.
- **Open (client):** who should see today's money on Home: `reports.view` (admin, office) is the default chosen here.

## 2026-11-27 (later): live desk errors under parallel load, EMAXCONNSESSION

- **Seen on live:** an `/expenses` request took 9.72 s. Probe from a signed-in browser: one request at a time is 80–140 ms, but 12 parallel requests that land on new instances take 10–11 s each, and with 8–14 parallel about 70% return the error screen. The status stays 200 because the error is streamed inside the RSC body (`E{"digest":…}`), so check body size, not status.
- **Cause (Vercel logs):** `(EMAXCONNSESSION) max clients reached in session mode - max clients are limited to pool_size: 15`. Every Vercel instance opens its own pool (up to 3), and a burst starts 10–18 instances. Start-up itself is fine: `[db] real desk ready in 29–242 ms`.
- **Fix:** `lib/db-target.ts` (unit test `tests/unit/db-target.test.ts`). The real desk uses the **transaction pooler** (`DATABASE_POOL_URL`, port 6543, max 3 per instance). The practice desk stays on the session pooler with 1 connection, because it relies on `search_path`. Migrations stay on `DATABASE_URL`, because they hold an advisory lock. The real desk no longer sends `search_path`.
- **To deploy:** add `DATABASE_POOL_URL` to Vercel Production: Supabase → Connect → Transaction pooler, the same URL as `DATABASE_URL` with port 6543. Then repeat the burst probe and check the logs for EMAXCONNSESSION.
- **Verified on live (PR #3 deployed):** 66 `/expenses` requests (4 one at a time, then bursts of 12, 20 and 30), 0 errors, all full pages. One at a time 116–138 ms, bursts at most 1.1 s (one cold start). Not yet tried: a save on live.
- **Open:** confirm on live whether Supavisor's transaction mode keeps the `statement_timeout` startup parameter. If not, set it on the role (`alter role … set statement_timeout = '15s'`). Decide what production does without `DATABASE_POOL_URL` (`withoutPoolUrl` in `lib/db-target.ts`).

## 2026-11-27: Phase 2 feature research (docs only)

- New `docs/PHASE-2-FEATURES.md`. It covers competitors (LogisticsX, Fleetbase, Fleetx, Fretron, LocoNav, BlackBuck, desktop bilty software), about 35 features by flow step marked Funnel / Hook / Pay, a plan shape, the build order, what not to build, and the open points (GSP, ULIP, WhatsApp API, payment gateway, GTA GST, TDS).
- First picks: documents due, public tracking page + QR on the bilty, Excel import, Gujarati, a "Made with" footer on shared papers.

## 2026-11-26 (later): production deploys from `main` with automatic migrations (branch `ci/production-deploy`)

- `.github/workflows/production.yml`: push to `main` → `vercel pull` + `vercel build --prod` → `scripts/migrate.sh` → `vercel deploy --prebuilt --prod`. One run at a time, queued. No tests in CI yet (still local, CLAUDE.md §11). Vercel Git deploys of `main` switched off in `vercel.json`.
- `scripts/migrate.sh` / `scripts/migrate.ts`: idempotent (Drizzle skips applied migrations), advisory lock, `lock_timeout 15s`, and a guard (`scripts/migrate-plan.ts`, unit tested) that refuses on an edited applied migration, an unknown applied migration (older code), or a back-dated new one.
- Found while testing on the Singapore staging DB: applied hashes mixed CRLF (Windows checkouts: 0000, 0002) and LF (0001). The guard compares ignoring line endings; `.gitattributes` now pins `drizzle/*.sql` and `*.sh` to LF so future hashes match everywhere.
- Verified on Singapore: two runs = "up to date", two at once = the second waits. **Open:** add the 3 GitHub secrets (DEPLOY.md §4) and confirm `.vercel/project.json` is linked to the production project before the first push to `main`.

## 2026-11-26: slow first clicks, prefetch storm, responsive fixes (branch `perf/startup-prefetch-responsive`)

### Why

On staging a click on GST waited ~10 s (7 requests finishing together). Measured in Edge: warm GST is ~150 ms; the wait was server start-up / a free connection, made worse by ~40 background prefetches per full page load (every sidebar and report link, each a DB-backed render) on a 5-connection pool.

### Changes

- **Start-up** (`server/db/index.ts`, `server/db/access.ts`): one timing line per instance in the logs (`[db] real desk ready in … ms (connect, settings+catalog synced|skipped, seed)`); the permission catalog is checked with one read (`accessCatalogInSync`) and the write transaction only runs when the code changed; settings row and catalog run in parallel. Singapore staging: 2366 ms (synced) → 881 ms (skipped).
- **Pool:** real desk `max 3`, practice `2`, `idle_timeout 20 s` (was 5 / kept forever), so idle Vercel instances give pooler slots back.
- **Prefetch only on intent:** every `next/link` replaced by `components/ui/IntentLink.tsx` (prefetches on hover / touch / focus). Full load of Reports: ~40 prefetches → 0. A unit test refuses direct `next/link` imports.
- **Click feedback without streaming:** `LinkPending` (`useLinkStatus`) + a CSS top bar in `styles/motion.css`. **No `loading.tsx` under `app/(desk)`**: it streams pages, so `notFound()` answered 200 instead of 404 and no-JS forms stayed hidden (E2E caught both). A unit test refuses it.
- **Responsive:** compact sidebar hides labels (were clipped to "Ho", "Tr"); one `<summary>` style (marker inside, 44 px row, rotating chevron, transform only); "Mark as paid" closed panel is one row (grid gap removed); 44 px hit areas on back links, "Show all", "+ Add expense", "+ Book a new parcel", "+ Start a new trip" (padding + negative margin, no layout shift); salary person page advances block aligned to the form width.
- ESLint ignores `.data/**` (generated databases and Playwright reports).

### Checks

`pnpm check` green (134 tests), `pnpm test:e2e` 172 passed (phone + desktop, EN + HI, no-JS, roles 404), all 18 tour hooks present (full tour walk not repeated). Production build run against the Singapore staging DB: sign-in, GST (370–880 ms from India), CSV, salary, practice desk.

### Found on the way

- **Singapore staging DB was missing migration `0002_advances_arrival`** (salary page failed with `relation "staff_advances" does not exist`). Applied with `scripts/migrate.ts` on 2026-11-26. **Production (Mumbai) needs `pnpm db:migrate` before this and the advances release are deployed.**
- Staging runs in `bom1` against a Singapore database: every query crosses regions (~60–70 ms each), so staging will always feel slower than production.

### Open points

- Inline links inside text (party names on challans, trips on a party, "Settings" on GST) are still under 44 px; padding would overlap neighbours. Decide whether to restyle as rows.

## 2026-11-25 (evening): advance khata, scorecards, motion, flow fixes (branch `feat/advances-reports-flow`)

### Advances to staff (Office work)

- **Client rules (Utsav, 2026-11-25):** many small cash advances a day; taken off salary automatically; what the salary can't cover **carries to next month**; **admin and office** record them, only admin cancels.
- `staff_advances` table (khata rows, never edited, cancelled only). Owed at a month's end = advances up to then − what earlier months took off (`salary_months.advance` now means "taken off this month"). `lib/salary.ts`: deductions first, then advance as far as the pay goes, rest `advanceCarried`.
- Unpaid months follow new advances live; a paid month is frozen; cancelling an advance is refused once that month (or later) is paid.
- Screens: `/salary/advances` (quick entry, comes back empty for the next one, day list + total), khata on each person's salary page, Give advance on Home office work, + New and Salary. Cash advances are in the cash book and its CSV.
- Migration `0002_advances_arrival`: table + RLS, old hand-typed advances moved into the khata, `trips.arrived_on` (filled from the change history), `advances.record` granted to the existing office role.

### Reports

- Reports index in two groups: **Money** and **Who is doing well**.
- `/reports/money`: in / out / left over for a month, received by mode, spent on (categories + salaries + advances), 6-month in vs out.
- `/reports/parties`: party score 0–100 (paid 50, oldest unpaid under 15 days 30, business vs biggest party 20), every part shown.
- `/reports/performance`: drivers and **hired truck owners** (grouped by the truck's owner name) by on-time arrival (70) and trips (30); trucks by profit. On time = `arrived_on` ≤ `expected_on`.

### Motion and menu

- `styles/motion.css`: screens settle in (`app/(desk)/template.tsx`), `<details>` panels open smoothly, messages fade in, buttons press. Transform/opacity only; reduced motion honoured.
- **Compact menu** on desktop: checkbox + CSS `:has()` (works without JS), remembered in cookie `td_sidebar`.

### Flow fixes (from a walk at 390 px)

- A loading truck with nothing on it asks to **load first**; the server refuses to send off an empty truck.
- A closed trip with money due shows **Collect the money still due** and a **Take payment** per party, which comes back to the trip.
- **Every save replaces the form in history** (`RedirectType.replace`): the phone's Back no longer reopens a filled form (a second Save used to book a duplicate). Unit test guards it.
- **Back goes where you came from**, named by that screen's heading (per-tab trail in sessionStorage); without history it is the old fixed link.
- Saved confirmation after trip, party, truck, driver, staff, login and challan edit saves.
- The big "mark arrived" button now records the arrival day (on-time scores depend on it).

### Open points (new, for the client)

- Score weights and bands (Good ≥ 75, Watch 50–74, Poor < 50) are our default: confirm or change in `lib/score.ts`.
- Hired truck owners are grouped by the name typed on the truck; a proper owner record (phone, rates, payments to them) would make the score sharper.
- Not built yet (seen in comparable tools): fuel log and mileage per truck, truck documents due (insurance, fitness, permit, PUC), POD photo/signature, e-way bill, TDS on lorry hire, trip cash given to drivers vs bills brought back.

## 2026-11-25: staging on Vercel, database moved to Mumbai, connection pool

- **Vercel project `transport-desk`** linked (`.vercel/`, git-ignored). Staging values are Preview-only. `.vercelignore` added so a CLI deploy never uploads `.env*` or `.data/`.
- **Hobby blocks deploys of commits by non-members** (Razin's commits on this branch). Staging was deployed from a clean copy without git history; the lasting fix is Vercel Pro with Razin on the team.
- **Staging database moved Singapore → Mumbai** (new Supabase project, session pooler `aws-0-ap-south-1`, migrated, RLS on every table, seeded on first request). Singapore made every query a ~60 ms hop from `bom1`.
- **Pool (`server/db/index.ts`):** real desk `max: 5`, practice `max: 2`, `idle_timeout: 0` (connections kept open; before, they closed after 5 s and the next request paid the pooler handshake), `max_lifetime` 30 min. Supabase's free session pooler allows ~15 clients across all instances: raise only with a bigger plan.
- **Measured on the preview** (signed in, from Kadodara, incl. ~0.1 s network): Home, Trips, Challans, Parties, Reports 0.12–0.29 s. Sign-in page ≈ a static file (0.10 s).
- Preview `SESSION_SECRET` was under 32 chars (build refused): replaced with a generated one.
- Open: production Supabase project in Mumbai with its own password; production env vars (no `SEED_DEMO`); the first production deploy (no env) is still live at transport-desk-psi.vercel.app.

## 2026-11-24: hardening before the first deploy (branch `fix/pre-deploy-hardening`)

Asked by the backend consultant: security and backend testing for 5–6 users, every error handled without exposing raw errors or blocking the app, then staging and production today. Context was built with code-review-graph (203 files, 732 nodes).

### Errors never replace the screen

- **`guardForm()`** (`server/guard.ts`) wraps all 14 form actions. `redirect` / `notFound` pass through (`unstable_rethrow`); signed out → login page; no permission → "denied"; anything else is logged as `[save failed] ref=xxxxxxxx` and the form comes back **with what was typed** and a plain message plus the reference. The raw error never reaches the browser.
- `AccessError` (signedOut / denied) replaces the plain `Error` in `assertCan`.
- `FormError` shows the failure messages (en + hi, `common.saveFailed`). `lib/failure.ts` maps database error codes to busy / taken / server.
- New `app/error.tsx` (sign-in and other screens outside the desk) and `app/global-error.tsx` (root layout).
- Already fine: a failed DB start isn't cached (the next request reconnects); production Next hides error messages (digest only).

### Security fixes (each with a test that failed before)

1. **Office could download the salary register** (`/api/export/salary` checked only `reports.export`). Now also needs `salary.view`; the Reports page hides the link.
2. **Login hashed any password length** (up to the 2 MB body limit). Over 200 characters is refused before scrypt.
3. **Supabase Data API:** migration `0001_enable_rls` switches row level security on for every table (the app is the owner, so it's unaffected); `tests/unit/rls.test.ts` fails if a new table forgets it. DEPLOY.md also turns the Data API off.

### Testing

- `tests/integrated/failures.test.ts`: DB failure mid-save (values kept, nothing written, no raw text, ref logged), denied role, salary export, oversized password.
- `tests/end-to-end/multi-user.spec.ts`: six signed-in devices at once; 4 book 8 challans simultaneously (all saved, 8 distinct numbers) while the driver and helper keep their limits.
- Playwright runs against staging with `E2E_BASE_URL` / `E2E_PASSWORD` / `VERCEL_BYPASS`. `SEED_DEMO=1` now seeds Postgres too, except on `VERCEL_ENV=production`.
- `pnpm check` and `pnpm test:e2e`: all pass (148 E2E).

### Deploy

`docs/DEPLOY.md`: two Supabase projects (staging, prod), one Vercel project (Preview = staging, Production = prod), secrets generated straight into Vercel.

### Staging database (same day)

- Supabase project `zxbsrzbgytpigyjqvbuz` is **staging**, in **Singapore** (pooler `aws-1-ap-southeast-1`). Production gets a new project in **Mumbai** next to the app (bom1). Decided with the consultant.
- Its direct connection is IPv6-only, so Vercel uses the Session pooler. The URL and the generated staging secrets are in git-ignored `.env.staging.local`.
- **`scripts/migrate.ts` had never run:** top-level await in a CommonJS script (`tsx` without `"type": "module"`). Wrapped in `main()`. Both migrations applied: 17 tables, all with RLS; the app user owns them (bypasses RLS).
- Local production build against staging: **E2E 148 passed** on real Postgres through the pooler (six devices: 20 challans, 20 distinct numbers). Practice desk opened by hand: its own `practice` schema through the pooler, real tables untouched.
- Not covered by any test yet: **the practice desk on Postgres** (only checked by hand).

### Open points (new)

10. **Cash book shows cash salary payments by name to the office role.** Normal for a cash book, but the client should confirm office may see them.
11. **Login rate limit is per server instance** (in memory). Fine for 5–6 users with scrypt; move it to the database if logins are attacked.
12. **Nightly backups live in the same database.** Download one weekly (Settings → Backup) or use Supabase Pro daily backups.
13. **Vercel Hobby is non-commercial only**: the client needs Pro.

## 2026-11-21 (evening): one staff table, logins per person with roles, migrations squashed

Asked by the backend consultant (after the client asked for admin access): roles **admin / office / driver / helper**, **a driver sees only their own trips**, drivers and employees merged, no new migrations.

### Database

- **`staff` replaces `drivers` + `employees`.**
  - One record per person, so a salaried driver is no longer entered twice.
  - `on_payroll` with a CHECK constraint (on payroll needs a salary and a joining date); a hired truck's driver is staff off payroll.
  - `trips.driver_id`, `salary_months.staff_id` and `users.staff_id` all point at it.
  - Settings → Drivers adds drivers off payroll. Salary → Add staff lists them under "Put a driver on salary", which opens the same record (no duplicate).
- **Migrations squashed** into one `drizzle/0000_init.sql` (nothing deployed yet). From the first `pnpm db:migrate` on Supabase onwards, only add migrations (written into CLAUDE.md §6).
- Local dev data was recreated: the old copy is in `.data/_old-before-squash/`, which can be deleted.

### Logins and roles (wired end to end)

- **A login per person:** login name + password (scrypt).
  - The cookie is signed with the new **`SESSION_SECRET`** and carries the user id + `session_version`.
  - `proxy.ts` checks only the signature. Every page (`requireAccess`), action (`assertCan`) and API route (`apiDenied`) loads the user, their active roles and permissions in one query.
  - A unit test fails if any page, route or action skips its check.
- **First run:** while no login exists, the sign-in page shows "Set up the first admin" and asks for `APP_PASSWORD` as a one-time setup key.
- **Settings → Users** (admin): add or edit a user (roles as checkboxes, link to a staff member), reset a password (forces a change, signs them out), switch a login off.
  - Guards: always at least one active admin; nobody switches off themselves; a driver login must link to a driver in Staff.
- **Change my password** (More / Settings). A first password must be changed before anything else.
- **What each role can do** (`lib/access.ts`; open point 8 with the client):
  - admin: everything;
  - office: desk work, but no cancels, salaries, settings, backups, history or logins;
  - driver: **only their own trips** (no `trips.all`; trips list, trip, loading memo and the trip actions are all scoped by `staff_id`), can mark left / arrived, deliver and collect;
  - helper: every trip, load and unload.
- **Screens follow permissions:** menus and tabs, Home's office links, Settings sections, and trip buttons (load, deliver, correct status, edit, trip money). A driver starts on Trips.
- **The audit log records who** (`audit_log.actor_id`, from the signed cookie, so no extra query inside the transaction).
- **Login rate limit:** 5 tries a minute per login name per IP, 30 per IP.
- **Local demo** (`SEED_DEMO=1`): logins admin, neha (office), ramesh (driver), kishan (helper), with the `APP_PASSWORD` from `.env.local`.

### Found and fixed on the way

- `logChange` looked up the user inside the write transaction. On the embedded database (one connection) every write hung. It now reads the id from the verified cookie.
- Existing roles keep their permissions when the code defaults change, by design (admin edits win). The dev database had the earlier driver default; it was recreated. **For live data, a changed default needs an explicit update** (or a roles editor; see Next).

### Verified

- `pnpm check`: 92 unit + integrated tests (staff rules, driver scoping, helper / office limits, setup key, sign-in, last-admin guard, password reset, audit actor), lint 0, build OK.
- `pnpm test:e2e`: 147 passed. Every screen including the Users pages in English / Hindi at 390 / 1440, plus a spec per role (the driver sees 1 trip and gets 404 elsewhere; helper and office limits).
- Signed in as each demo login on the dev server; the Users form checked at 390 px in Hindi.

### Before deploying (new)

- Add **`SESSION_SECRET`** (32+ random characters) to Vercel and to `.env.production` / `.env.production.local`. Production refuses to start without it.
- `APP_PASSWORD` becomes the setup key: give it to the owner once, to create their admin login.

### Next

1. Client: confirm what each role may do (open point 8) and whether drivers may close a trip (currently yes, under "advance").
2. A roles editor (which permissions each role has) if the client wants to change them themselves. Today that is code plus a data update.
3. Commit (not done; waiting for the OK), then deploy.

## 2026-11-21 (later): local testing setup (unit, integrated, end-to-end)

The backend consultant asked for tests with a separate test database and seed data, local only (no CI). Everything was committed first (`fc4bd2e`).

### Set up

- **Unit** (`tests/unit/`, Vitest project `unit`): the 11 existing `lib/` test files, moved from `lib/`.
- **Integrated** (`tests/integrated/`, project `integrated`):
  - server actions and queries run against **in-memory PGlite**: migrated once per file, then a fresh copy per test;
  - Next's `cookies` / `headers` / `redirect` / `revalidatePath` / `server-only` are mocked (`tests/fixtures/next-mocks.ts`);
  - reads `tests/.env.test`.
- **End-to-end** (`tests/end-to-end/`, Playwright 1.65.0, the only new dependency):
  - runs a production build on :3300 against `.data/e2e` (wiped and seeded every run), in the installed Chrome at phone 390 and desktop 1440;
  - covers login, every screen in English and Hindi (200 status, one h1, no console errors, no sideways scroll), and challan booking and a refused save with JS off.
- **Seams in app code:**
  - `setDatabasesForTest()` in `server/db/index.ts` (refused unless `NODE_ENV=test`);
  - `TD_DATA_DIR` for the PGlite folder.
- **Scripts:** `test`, `test:unit`, `test:int`, `test:e2e`, `test:all`.

### Bugs the tests caught (fixed, each with its test)

1. **Cancelling a challan re-cancelled payments that were already cancelled**, writing duplicate cancel entries into the change history (`server/actions/challans.ts`).
2. **CSV formula injection:** a party named `=HYPERLINK(...)` became a live formula in Excel. Text cells starting with `= + - @` now get a `'` prefix, and plain numbers such as `-1500.00` are left alone so Excel still sums them (`lib/csv.ts`).
3. **Two `<h1>` headings** on the salary register, salary slip, challan print and loading memo: the letterhead name is now a paragraph.
4. **On phones, the salary register and slip scrolled sideways**: the letterhead badge couldn't wrap. The header wraps now.

### Verified

- `pnpm check` passes: 61 unit + integrated tests, about 4 s.
- `pnpm test:e2e`: 125 passed.

### Not covered yet (next tests to write)

- Trips (load / unload after departure, status backwards), expenses with a photo (size, fake type), salary edge months, reports totals versus the ledger, the practice desk never writing to real data, login rate limiting.
- The guided tour as an E2E spec.
- Concurrency (two bookings at once) needs real Postgres; PGlite has one connection.

## 2026-11-21: users, roles and permissions (database layer)

After the demo the client asked for admin access, which means separate logins. The backend consultant asked for the database to have users, roles, permissions, role permissions and user roles.

### Done

- **Migration `drizzle/0002_access_rbac.sql`** (additive only, nothing existing changes shape):
  - new tables `users`, `roles`, `permissions`, `role_permissions` and `user_roles`;
  - `audit_log.actor_id` records who made each change.
- **`lib/access.ts`** holds the permission catalog (26 keys, `as const`), the 4 system roles (admin, office, driver, helper) and their default matrix. System roles the code drops are switched off on start.
- **`server/db/access.ts`** `ensureAccessCatalog()` runs on start (real and practice desks):
  - syncs permission keys (keys the code drops are retired, not deleted);
  - creates any missing system roles with their defaults;
  - tops Admin up to every permission.
- **`lib/password.ts`**: scrypt hashes from node:crypto, no new dependency. Parameters are stored with each hash.
- **Backup** now includes the access tables. Users are included **without password hashes**.
- **Checks:** `pnpm check` passes with 40 tests; all 3 migrations apply to a fresh PGlite.

### Not done yet (the app still logs in with the one shared `APP_PASSWORD`)

1. Login by user (login + password), with a session token carrying `userId` and `sessionVersion`, checked against the DB on each action.
2. Replace `assertAdmin()` with `assertCan(permission)` in every action and API route, and hide nav items and buttons the user can't use.
3. `logChange()` writes `actorId`.
4. Settings → Users and roles screen (Office work), plus "change password on first sign-in".
5. Bootstrap: when `users` is empty, the first sign-in with `APP_PASSWORD` creates the Admin, then `APP_PASSWORD` stops working.
6. Practice desk: a sample owner, plus the tour steps re-checked.
7. Supabase: enable RLS (no policies) on all public tables, so the Data API can't read them. The app connects as the DB owner, so it is unaffected.

### Open points with the client

8. **Roles decided (Utsav, 2026-11-21): admin, office, driver, helper** (`lib/access.ts`). Still open with the client: what each may do. Defaults: admin = everything; office = desk work, but no cancelling money records, salaries, settings, backups, history or logins; driver = see trips and parcels, left / arrived, deliver and collect; helper = see trips and parcels, load and unload. Trip permissions are split into `trips.manage` / `trips.load` / `trips.advance` / `trips.deliver` for this. Also open: should a driver see only their own trips? That would use `users.employee_id` → `trips.driver_id`.
9. Drivers get a login and see only their own trips (decided 2026-11-21).

## 2026-11-20 (later): one flow everywhere, practice desk, guided tour

Utsav: the flow felt confusing. He wanted one flow that every step and screen follows, anything else they need, and an interactive tour that waits for the user to act before moving on.

### Why it felt confusing (before)

- Trips and challans were separate islands: putting parcels on a truck meant editing each challan.
- Delivery and collection were buried in status buttons.
- Home showed four equal shortcuts with no order.
- Nothing told the admin what comes next.

### Changed

- **One five-step flow** (`lib/flow.ts`, tested): Book → Load → On the road → Deliver → Collect.
  - Home is now a **work board** (`FlowBoard`): each step shows what is waiting and one button. "Office work" (expenses, payment, salary, reports) sits below it.
  - **`FlowBar`** ("you are here") is on New challan, challan, trip, new trip, record payment and reminders.
  - **Challan "Next step" card** (`NextStep`) shows one action for each state:
    - load it on a truck that is loading (one tap), or start a new trip with it;
    - open the trip;
    - mark delivered;
    - collect (Cash / UPI / Bank);
    - done.
  - **Trip screen by stage:**
    - the road card has one big next-action button (`advanceTrip`): Truck has left → Arrived → Close;
    - while loading, a **loading checklist** of waiting parcels, those for the same destination first (`LoadPanel`, `loadOnTrip`), and "Take off truck";
    - once arrived, a **delivery checklist** where each parcel is delivered, with To-Pay money taken in the same tap (`deliverChallan`);
    - the old status row sits under "Correct the status".
  - **Trips list** is grouped in flow order: Loading, On the road, Arrived (deliver), Closed.
  - **Start a trip from a parcel:** `/trips/new?challan=` loads it on save.
- **Added because a transport office needs it:**
  - a **loading memo** to print for the driver (`/trips/[id]/print`), with To-Pay money to collect;
  - a **WhatsApp payment receipt** after recording a payment;
  - **Truck hire** as an expense category;
  - a **Getting started** checklist on an empty real desk;
  - **Add to Home screen** (`app/manifest.ts`).
- **Practice desk** (separate database with sample data, banner, Start over, Back to my desk). Open it from More or Settings ("Take the tour" / "Practice desk") or from Getting started.
- **Guided tour**, 27 steps (`lib/tour.ts`, `components/tour/*`):
  - Spotlight and talk bubble; each step waits for the real action (tap, pick, type).
  - Survives page changes and server redirects, and offers "Take me there" if the person wanders off.
  - Escape pauses it, and "End tour" is always visible.
  - Hindi + English.

### Verified

- `pnpm check` passes: 37 tests and the build.
- The **full tour was run in Chrome at 390 and 1440 px**: a real challan was booked, loaded, dispatched, arrived and delivered with money on the practice desk; then party, ledger, office, language, and Finish back to the real desk. No console errors.
- Hindi tour and screens: no horizontal overflow.
- Regression flows still pass, including **booking a challan with JS off**.
- **Fixed during checks:** a delivery row overflowed on phones (grid column min-width), now guarded globally with `fieldset { min-width: 0 }` and `minmax(0,1fr)` rows.

### Not verified

- The practice `search_path` on Supabase's pooler. The code refuses (rather than touching real data) if it isn't honoured; if so, use the direct connection for practice.
- Lighthouse, still blocked by auto mode.
- A real phone.
- Native-speaker check of the new Hindi tour text.

### Next

1. Utsav walks the tour: More → Take the tour.
2. Send the client the open points below, plus a screen recording of the tour.
3. Deploy: Utsav will do it later (said 2026-11-20). Steps are in README → Deploy; afterwards, test the practice desk on Supabase and run Lighthouse.

## 2026-11-20: Phase 1 built (local)

**State:** every Phase 1 screen in the feature document is built and runs locally on the embedded database. Branch `build/phase-1`, **nothing committed yet**, not deployed.

### What's built (feature doc section → where)

| Doc        | Feature                                                                                                               | Screen / code                                                                                                                 |
| ---------- | --------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| 4.1        | Truck + driver masters                                                                                                | Settings → Trucks / Drivers (`app/(desk)/settings/trucks`, `/drivers`)                                                        |
| 4.1        | Trips with status Loading → In transit → Arrived → Closed                                                             | `/trips`, `/trips/new`, `/trips/[id]` (status stepper; In transit moves its challans to In transit)                           |
| 4.1, 4.3.1 | "What is on this truck?"                                                                                              | `/trips/[id]`: parties, packages, freight, still to collect, challans grouped by the party who pays, trip expenses and profit |
| 4.2        | Vendor (party) master + profile totals                                                                                | `/vendors`, `/vendors/[id]` (total business, received, pending, old balance)                                                  |
| 4.3        | Challan: auto number, trip + parties, goods, freight, Paid / To-Pay / Billed later, status                            | `/challans/new` (4 steps), `/challans/[id]`, `/challans/[id]/edit` (goods/trip only)                                          |
| 4.3        | A4 print + WhatsApp share, search by number / party / truck / date                                                    | `/challans/[id]/print`, `/challans?q=&day=`                                                                                   |
| 4.4        | Payments (Cash / UPI / Bank), Pending / Part paid / Udhaar, ledger with running balance, overdue reminders + WhatsApp | `/payments/new`, `/vendors/[id]`, `/vendors/reminders`                                                                        |
| 4.5        | Expenses with categories, mode, truck / trip link, bill photo; trip / truck / month reports                           | `/expenses`, `/expenses/new`, `/expenses/[id]`, `/reports/expenses`, `/reports/trip-profit`                                   |
| 4.6        | Staff, monthly attendance, advances, deductions, net salary, mark paid, slip, register                                | `/salary`, `/salary/[id]`, `/salary/[id]/slip`, `/salary/register`, `/salary/staff/*`                                         |
| 4.7        | GST settings, included / extra per challan, tax invoice, monthly summary to Excel                                     | Settings, `/challans/[id]/print?as=invoice`, `/gst`                                                                           |
| 4.8        | Dashboard                                                                                                             | `/` (to collect, today's collection by mode, today's spend, trucks on the road, shortcuts, reminders)                         |
| 4.9        | Cash book, outstanding, trip profit, expense report, salary register; PDF + Excel; daily backup                       | `/reports/*`, CSV via `/api/export/[report]`, PDF via print, nightly `/api/cron/backup` (keeps 30) + download in Settings     |
| 2, 3       | Phone first, Hindi / English switch on every screen, nothing deleted by accident, edits logged                        | AppShell + LangSwitch, cancel instead of delete, `audit_log` + "Change history" on records                                    |

### Design references (research 2026-11-20)

- **Ledger and reminders:** Khatabook / Vyapar pattern. Running balance per party, "+ charged / − received" signed amounts on phones, a one-tap WhatsApp reminder with the text ready.
- **Trip detail:** logistics-dashboard pattern (Dribbble / Contra fleet and shipment dashboards). A status stepper, then the load grouped by customer, with the money still out shown up front.
- **Forms:** the step-by-step editor Utsav approved for the internal tools (one job per screen), big tap choices instead of dropdowns, native pickers on phones.
- **Lists:** ruled rows, not card grids (Utsav's earlier feedback on the internal tools).
- **Own:** the "route rail" (truck on a dashed road between two places) as the tool's signature; the dark "road" ground only for the day's summary and trip status. Fonts IBM Plex Sans + Plex Sans Devanagari + Plex Mono (truck plates, challan numbers).

### Decisions taken (sensible defaults, change if the client wants)

- **Who owes a challan:** sender for Paid and Billed later, receiver for To-Pay. Paid challans record their payment (with mode) at booking, so the cash book and ledger agree.
- **Challan amounts can't be edited** after booking (goods, places and trip can). Cancel and rebook, so the ledger never changes silently.
- **Salary formula:** monthly × (present + half days ÷ 2) ÷ days in month, rounded to whole rupees, minus advance and deductions. Present defaults to the full month. Salary frozen per month.
- **Overdue reminder:** balance older than 15 days (Settings), oldest unpaid charge found first-in-first-out.
- **Challan number format:** prefix (Settings, e.g. `KDR/`) + 4-digit serial. The next number is set in Settings and can only go forward.
- **Excel = CSV** (UTF-8 BOM, opens in Excel with Hindi intact). **PDF = print → Save as PDF.** No extra libraries.
- **Backups:** nightly gzip JSON in the database (last 30) + download any time. Restore is manual for now.

### Open points with the client (from the doc, section 8, plus new ones)

1. Their paper challan format and numbering, so `/challans/[id]/print` can match it (the current layout is a common bilty layout). One copy or three (consignor / consignee / office)?
2. Challan per parcel or per consignment: the tool handles both (one challan = any number of packages).
3. Salary: fixed monthly (built) or a per-trip driver allowance too?
4. GST treatment from their CA (rate, reverse charge, exemptions). It's configurable today (default rate, included / extra / none per challan), nothing hard-coded. CGST/SGST/IGST split not shown yet.
5. Opening balances from the paper khata: supported per party ("old balance") and opening cash (Settings). Old challans are not imported.
6. **New:** the business name, address, phone and GSTIN for the letterhead (Settings).
7. **New:** party advance or credit (negative old balance) isn't supported in the form yet.

### Verified (2026-11-20)

- `pnpm check` passes: typecheck, lint with 0 warnings, 27 unit tests (money, GST, salary, ledger, FIFO overdue, dates, CSV, WhatsApp numbers, amount in words, session, image sniffing), production build.
- In Chrome (playwright-core + system Chrome) with demo data, at 390 px and 1440 px, every screen returns 200 with no console errors.
- These flows work end to end:
  - a challan through all 4 steps (empty step blocked, new receiver typed in place, trip fills To, Paid in cash, GST 5% extra = ₹2,625);
  - a payment against a challan;
  - an expense with a photo (shrunk to JPEG in the browser, shown on the expense page);
  - a refused save keeping what was typed;
  - salary marked paid;
  - the Hindi switch (`<html lang="hi-IN">`);
  - **a challan booked with JavaScript off.**
- Our own first-load JS is about 10 KB gzipped (180 KB total on the login page, of which about 170 KB is the Next + React runtime).

### Not verified yet

- **Lighthouse** wasn't run: the auto-mode permission check blocked the run. Run it on `pnpm build && pnpm start -p 3100` after logging in.
- **Postgres / Supabase:** only the embedded database has been used; `DATABASE_URL` and `pnpm db:migrate` are untested against a real server.
- **On a phone:** not tested on a real phone (camera capture, WhatsApp hand-off, printing from a phone), and not with VoiceOver.
- **Hindi wording** needs a native speaker's read.

### Next

1. Utsav reviews locally: `SEED_DEMO=1 pnpm dev` on an empty `.data/`, password in `.env.local`.
2. Send the open points above to the client; match the print to their paper challan.
3. Deploy (needs Utsav's OK):
   1. create a Supabase project in Mumbai and run `DATABASE_URL=… pnpm db:migrate`;
   2. create a Vercel project (region `bom1`) with `APP_PASSWORD`, `DATABASE_URL` and `CRON_SECRET`;
   3. run Lighthouse on the live URL.
4. Add a commit and a GitHub remote when Utsav asks.
5. Phase 2 (doc section 5) only if needed.
