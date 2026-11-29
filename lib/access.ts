/**
 * Who may do what. Permissions are owned by the code (every key below is checked somewhere),
 * so this list is the source of truth and is synced into the `permissions` table on start.
 * Roles are data: the system roles below are seeded once, and an admin can change the
 * non-admin ones later. The Admin role always holds every permission.
 *
 * Roles agreed with Utsav (2026-11-21): admin, office, driver, helper. What each may do is our
 * sensible default, not the client's decision (open point in docs/PROGRESS.md).
 */

export const PERMISSIONS = [
  // Flow: Book → Load → On the road → Deliver → Collect
  "challans.view",
  "challans.book",
  "challans.edit",
  "challans.cancel",
  "trips.view",
  "trips.all", // every trip; without it a driver sees only trips where they are the driver
  "trips.manage", // new / edit trip, correct a status
  "trips.load", // put parcels on a loading truck, take them off
  "trips.advance", // truck has left, truck has arrived, close
  "trips.deliver", // mark a parcel delivered, collecting To-Pay money in the same tap
  "parties.view",
  "parties.manage",
  "payments.record",
  "payments.cancel",
  // Office work
  "expenses.view",
  "expenses.record",
  "expenses.cancel",
  "salary.view",
  "salary.manage",
  "advances.record", // cash advance to a worker (taken off their salary)
  "advances.cancel",
  "gst.view",
  "reports.view",
  "reports.export",
  "masters.manage", // trucks, drivers, staff
  "settings.manage",
  "backup.download",
  "audit.view",
  "users.manage", // users, roles, who holds which role
] as const;
export type Permission = (typeof PERMISSIONS)[number];

export const SYSTEM_ROLES = ["admin", "office", "driver", "helper"] as const;
export type SystemRole = (typeof SYSTEM_ROLES)[number];

export const ROLE_NAMES = {
  admin: "Admin",
  office: "Office",
  driver: "Driver",
  helper: "Helper",
} as const satisfies Record<SystemRole, string>;

/**
 * Permissions each system role starts with.
 * - admin: everything (never stored short; topped up on every start).
 * - office: the day's desk work. Cancelling money records, salaries, settings, backups,
 *   change history and logins stay with the admin.
 * - driver: only their own trips (no `trips.all`): see them, mark left / arrived, deliver and
 *   collect. Their login must be linked to their staff record (users.staff_id).
 * - helper: loading on any truck: see trips and parcels, load and unload.
 */
export const DEFAULT_ROLE_PERMISSIONS = {
  admin: PERMISSIONS,
  office: [
    "challans.view",
    "challans.book",
    "challans.edit",
    "trips.view",
    "trips.all",
    "trips.manage",
    "trips.load",
    "trips.advance",
    "trips.deliver",
    "parties.view",
    "parties.manage",
    "payments.record",
    "expenses.view",
    "expenses.record",
    "advances.record",
    "gst.view",
    "reports.view",
    "reports.export",
    "masters.manage",
  ],
  driver: ["trips.view", "trips.advance", "trips.deliver"],
  helper: ["challans.view", "trips.view", "trips.all", "trips.load"],
} as const satisfies Record<SystemRole, readonly Permission[]>;

export function isPermission(value: string): value is Permission {
  const all: readonly string[] = PERMISSIONS;
  return all.includes(value);
}

export function isSystemRole(value: string | null): value is SystemRole {
  const all: readonly (string | null)[] = SYSTEM_ROLES;
  return all.includes(value);
}

/** The union of permissions from every role a user holds (unknown keys are dropped). */
export function permissionSet(keys: readonly string[]): ReadonlySet<Permission> {
  return new Set(keys.filter(isPermission));
}

/** The sidebar modules the role editor groups permissions under (Settings → Roles), in order. */
export const PERMISSION_MODULES = [
  "trips",
  "challans",
  "parties",
  "expenses",
  "salary",
  "gst",
  "reports",
  "settings",
] as const;
export type PermissionModule = (typeof PERMISSION_MODULES)[number];

/** Every permission under exactly one module (tests/unit/access.test.ts checks it). */
export const PERMISSION_GROUPS = [
  {
    module: "trips",
    keys: ["trips.view", "trips.all", "trips.manage", "trips.load", "trips.advance", "trips.deliver"],
  },
  { module: "challans", keys: ["challans.view", "challans.book", "challans.edit", "challans.cancel"] },
  {
    module: "parties",
    keys: ["parties.view", "parties.manage", "payments.record", "payments.cancel"],
  },
  { module: "expenses", keys: ["expenses.view", "expenses.record", "expenses.cancel"] },
  { module: "salary", keys: ["salary.view", "salary.manage", "advances.record", "advances.cancel"] },
  { module: "gst", keys: ["gst.view"] },
  { module: "reports", keys: ["reports.view", "reports.export"] },
  {
    module: "settings",
    keys: ["masters.manage", "settings.manage", "backup.download", "audit.view", "users.manage"],
  },
] as const satisfies readonly { module: PermissionModule; keys: readonly Permission[] }[];

/**
 * The permission an action's screens can't work without: the list or detail page it starts from
 * or comes back to. Saving a role adds it (completeGrant). Deliberately not "the module's View":
 * giving advances (Office) must not reveal everyone's salary.
 */
export const PERMISSION_REQUIRES = {
  "challans.book": "challans.view",
  "challans.edit": "challans.view",
  "challans.cancel": "challans.view",
  "trips.all": "trips.view",
  "trips.manage": "trips.view",
  "trips.load": "trips.view",
  "trips.advance": "trips.view",
  "trips.deliver": "trips.view",
  "parties.manage": "parties.view",
  "payments.record": "parties.view",
  "payments.cancel": "parties.view",
  "expenses.record": "expenses.view",
  "expenses.cancel": "expenses.view",
  "salary.manage": "salary.view",
  "advances.cancel": "advances.record",
  "reports.export": "reports.view",
} as const satisfies Partial<Record<Permission, Permission>>;

/**
 * Only the Admin role holds these. A role that could manage logins and roles could raise its own
 * access and get around "always at least one active admin".
 */
export const ADMIN_ONLY = ["users.manage"] as const satisfies readonly Permission[];

export function isGrantable(key: Permission): boolean {
  const adminOnly: readonly Permission[] = ADMIN_ONLY;
  return !adminOnly.includes(key);
}

function requiredBy(key: Permission): Permission | undefined {
  const map: Partial<Record<Permission, Permission>> = PERMISSION_REQUIRES;
  return map[key];
}

/** The keys plus every permission they need (transitively), once each, in PERMISSIONS order. */
export function completeGrant(keys: readonly Permission[]): Permission[] {
  const held = new Set<Permission>();
  for (const key of keys) {
    for (let k: Permission | undefined = key; k && !held.has(k); k = requiredBy(k)) held.add(k);
  }
  return PERMISSIONS.filter((p) => held.has(p));
}

/**
 * Where a person starts: the work board when they see parcels, else their trips, else the menu.
 * Home, the logo and sign-in all use it, so nobody is sent to a screen they can't open.
 */
export function landingPath(permissions: ReadonlySet<Permission>): "/" | "/trips" | "/more" {
  if (permissions.has("challans.view")) return "/";
  if (permissions.has("trips.view")) return "/trips";
  return "/more";
}
