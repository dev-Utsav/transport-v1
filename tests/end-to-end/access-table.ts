import type { APIRequestContext, Page } from "@playwright/test";
import { expect } from "@playwright/test";

import type { Permission } from "@/lib/access";
import { E2E_PASSWORD } from "@/playwright.config";

/**
 * The access table every URL is checked against (access-matrix.spec.ts per role,
 * permission-matrix.spec.ts per permission). It mirrors each page's `requireAccess(...)` and each
 * route's `apiDenied(...)`.
 */
export type Route = { pattern: RegExp; anyOf: readonly Permission[] };

/** Mirrors each page's `requireAccess(...)` / route's `apiDenied(...)`. [] = any signed-in person. */
export const PAGES: Route[] = [
  { pattern: /^\/$/, anyOf: [] },
  { pattern: /^\/more$/, anyOf: [] },
  { pattern: /^\/account\/password$/, anyOf: [] },
  { pattern: /^\/new$/, anyOf: ["challans.book"] },
  { pattern: /^\/challans$/, anyOf: ["challans.view"] },
  { pattern: /^\/challans\/new$/, anyOf: ["challans.book"] },
  { pattern: /^\/challans\/\d+$/, anyOf: ["challans.view"] },
  { pattern: /^\/challans\/\d+\/print$/, anyOf: ["challans.view"] },
  { pattern: /^\/challans\/\d+\/edit$/, anyOf: ["challans.edit"] },
  { pattern: /^\/trips$/, anyOf: ["trips.view"] },
  { pattern: /^\/trips\/new$/, anyOf: ["trips.manage"] },
  { pattern: /^\/trips\/\d+$/, anyOf: ["trips.view"] },
  { pattern: /^\/trips\/\d+\/print$/, anyOf: ["trips.view"] },
  { pattern: /^\/trips\/\d+\/edit$/, anyOf: ["trips.manage"] },
  { pattern: /^\/vendors$/, anyOf: ["parties.view"] },
  { pattern: /^\/vendors\/reminders$/, anyOf: ["parties.view"] },
  { pattern: /^\/vendors\/new$/, anyOf: ["parties.manage"] },
  { pattern: /^\/vendors\/\d+$/, anyOf: ["parties.view"] },
  { pattern: /^\/vendors\/\d+\/edit$/, anyOf: ["parties.manage"] },
  { pattern: /^\/payments\/new$/, anyOf: ["payments.record"] },
  { pattern: /^\/expenses$/, anyOf: ["expenses.view"] },
  { pattern: /^\/expenses\/new$/, anyOf: ["expenses.record"] },
  { pattern: /^\/expenses\/\d+$/, anyOf: ["expenses.view"] },
  { pattern: /^\/gst$/, anyOf: ["gst.view"] },
  { pattern: /^\/reports$/, anyOf: ["reports.view"] },
  { pattern: /^\/reports\/parties$/, anyOf: ["reports.view", "parties.view"] },
  {
    pattern: /^\/reports\/(cash-book|expenses|money|outstanding|performance|trip-profit)$/,
    anyOf: ["reports.view"],
  },
  { pattern: /^\/salary$/, anyOf: ["salary.view"] },
  { pattern: /^\/salary\/register$/, anyOf: ["salary.view"] },
  { pattern: /^\/salary\/advances$/, anyOf: ["advances.record"] },
  { pattern: /^\/salary\/staff\/new$/, anyOf: ["salary.manage"] },
  { pattern: /^\/salary\/staff\/\d+$/, anyOf: ["salary.manage"] },
  { pattern: /^\/salary\/\d+$/, anyOf: ["salary.view"] },
  { pattern: /^\/salary\/\d+\/slip$/, anyOf: ["salary.view"] },
  // Everyone: language and change password; the tour (admin) and each office section by permission.
  { pattern: /^\/settings$/, anyOf: [] },
  { pattern: /^\/settings\/(trucks|drivers)$/, anyOf: ["masters.manage"] },
  { pattern: /^\/settings\/users$/, anyOf: ["users.manage"] },
  { pattern: /^\/settings\/users\/new$/, anyOf: ["users.manage"] },
  { pattern: /^\/settings\/users\/\d+$/, anyOf: ["users.manage"] },
  { pattern: /^\/settings\/roles$/, anyOf: ["users.manage"] },
  { pattern: /^\/settings\/roles\/\d+$/, anyOf: ["users.manage"] },
];

export const SALARY_EXPORT: readonly Permission[] = ["reports.export", "salary.view"];
export const APIS: { url: string; anyOf: readonly Permission[]; all?: boolean }[] = [
  { url: "/api/backup", anyOf: ["backup.download"] },
  { url: "/api/backup/1", anyOf: ["backup.download"] },
  { url: "/api/bill/1", anyOf: ["expenses.view"] },
  ...["gst", "expenses", "trip-profit", "outstanding", "cash-book", "ledger"].map((r) => ({
    url: `/api/export/${r}`,
    anyOf: ["reports.export"] as const,
  })),
  // Needs both: reports.export, then salary.view.
  { url: "/api/export/salary", anyOf: SALARY_EXPORT, all: true },
];

/** URLs with a sample id in them: found as admin from the list screens, so ids always exist. */
export const LISTS = [
  "/challans",
  "/trips",
  "/vendors",
  "/expenses",
  "/salary",
  "/settings/users",
  "/settings/roles",
];
export const DETAIL =
  /href="(\/(?:challans|trips|vendors|expenses|salary|settings\/users|settings\/roles)\/\d+[^"]*)"/g;

export function routeOf(url: string): Route | undefined {
  const pathname = url.split("?")[0] ?? url;
  return PAGES.find((r) => r.pattern.test(pathname));
}

export async function signIn(page: Page, login: string): Promise<APIRequestContext> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    await page.goto("/login");
    await page.getByLabel("Login name").fill(login);
    await page.getByLabel("Password").fill(E2E_PASSWORD);
    await page.getByRole("button", { name: "Open the desk" }).click();
    // The app allows 5 sign-ins a minute per name (on purpose) and the suite reuses the demo
    // logins: wait that minute out once rather than fail on the app's own protection.
    const left = await page
      .waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 30_000 })
      .then(() => true)
      .catch(() => false);
    if (left) return page.request;
    if (attempt === 0 && (await page.getByText("Too many tries").isVisible())) {
      await page.waitForTimeout(61_000);
      continue;
    }
    break;
  }
  // A cold server can take a while to sign in (see PROGRESS.md, slow first clicks).
  await expect(page).not.toHaveURL(/\/login/);
  return page.request;
}

export async function status(req: APIRequestContext, url: string): Promise<number> {
  try {
    return (await req.get(url, { maxRedirects: 0 })).status();
  } catch {
    // One retry on a dropped connection (seen against the deployed desk), not on a wrong status.
    return (await req.get(url, { maxRedirects: 0 })).status();
  }
}

/** Every URL to probe: static ones from the table, detail ones found in the admin's lists. */
export async function collectUrls(admin: APIRequestContext): Promise<string[]> {
  // Concrete URLs: static ones from the table, detail ones from the admin's lists.
  const urls = new Set<string>([
    "/",
    "/more",
    "/account/password",
    "/new",
    "/challans",
    "/challans/new",
    "/trips",
    "/trips/new",
    "/vendors",
    "/vendors/reminders",
    "/vendors/new",
    "/payments/new",
    "/expenses",
    "/expenses/new",
    "/gst",
    "/reports",
    "/reports/parties",
    "/reports/cash-book",
    "/reports/expenses",
    "/reports/money",
    "/reports/outstanding",
    "/reports/performance",
    "/reports/trip-profit",
    "/salary",
    "/salary/register",
    "/salary/advances",
    "/salary/staff/new",
    "/settings",
    "/settings/trucks",
    "/settings/drivers",
    "/settings/users",
    "/settings/users/new",
    "/settings/roles",
  ]);
  for (const list of LISTS) {
    const html = await (await admin.get(list)).text();
    for (const [, href] of html.matchAll(DETAIL)) if (href) urls.add(href.replaceAll("&amp;", "&"));
  }
  for (const u of [...urls]) {
    if (/^\/salary\/\d+/.test(u)) {
      // A person's salary page links to their slip and their staff record.
      const html = await (await admin.get(u)).text();
      for (const [, href] of html.matchAll(/href="(\/salary\/(?:\d+\/slip|staff\/\d+)[^"]*)"/g)) {
        if (href) urls.add(href.replaceAll("&amp;", "&"));
      }
    }
    if (/^\/(challans|trips|vendors)\/\d+$/.test(u)) {
      urls.add(`${u}/${u.startsWith("/vendors") ? "edit" : "print"}`);
      if (u.startsWith("/challans") || u.startsWith("/trips")) urls.add(`${u}/edit`);
    }
  }

  return [...urls];
}
