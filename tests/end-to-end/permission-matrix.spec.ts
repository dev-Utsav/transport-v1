import { expect, test } from "@playwright/test";
import type { APIRequestContext, Browser, Page } from "@playwright/test";

import {
  DEFAULT_ROLE_PERMISSIONS,
  PERMISSIONS,
  completeGrant,
  isGrantable,
  type Permission,
} from "@/lib/access";
import { APIS, collectUrls, routeOf, signIn, status } from "@/tests/end-to-end/access-table";

/**
 * Settings → Roles lets the admin mix permissions freely, so access is checked permission by
 * permission, not only for the four default roles (access-matrix.spec.ts). For each permission P
 * an admin can grant, the Helper role is saved through the real screen holding only P (plus the
 * View it needs), and kishan, already signed in, must:
 * - open exactly the URLs that grant allows: a page answers 404 otherwise, an API 403;
 * - be shown no link to a screen or file that grant doesn't open.
 * kishan's session is never renewed: each new grant applies on his next request.
 * Runs after the phone and desktop projects (it rewrites the Helper role), then restores it.
 */
test.use({ storageState: { cookies: [], origins: [] } });

/** The role id behind a name on Settings → Roles. */
async function roleIdOf(admin: APIRequestContext, name: string): Promise<number> {
  const html = await (await admin.get("/settings/roles")).text();
  for (const [, id, inner] of html.matchAll(/href="\/settings\/roles\/(\d+)"[^>]*>([\s\S]*?)<\/a>/g)) {
    if (inner?.includes(`>${name}<`)) return Number(id);
  }
  throw new Error(`no role ${name} on /settings/roles`);
}

/** Saves a role through the screen with JavaScript off: exactly `keys` ticked. */
async function saveRole(page: Page, roleId: number, keys: readonly Permission[]): Promise<void> {
  await page.goto(`/settings/roles/${roleId}`);
  const boxes = page.locator('input[name="permission"]');
  for (const box of await boxes.all()) await box.setChecked(false);
  for (const key of keys) await page.locator(`input[name="permission"][value="${key}"]`).check();
  await page.locator("form button[type=submit]").last().click();
  await expect(page).toHaveURL(new RegExp(`/settings/roles/${roleId}\\?saved=1$`));
}

async function adminPage(browser: Browser): Promise<{ page: Page; req: APIRequestContext }> {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  const req = await signIn(page, "admin");
  return { page, req };
}

/** What a holder of `grant` may open, by the same table the pages and routes follow. */
function opens(grant: ReadonlySet<Permission>, url: string): boolean | "redirect" | "unknown" {
  const path = url.split(/[?#]/)[0] ?? url;
  if (path.startsWith("/api/")) {
    const api = APIS.find((a) => a.url === path) ?? apiPattern(path);
    if (!api) return "unknown";
    return api.all ? api.anyOf.every((p) => grant.has(p)) : api.anyOf.some((p) => grant.has(p));
  }
  const route = routeOf(path);
  if (!route) return "unknown";
  // Home is the work board; without challans.view the person is sent on to their trips.
  if (path === "/" && !grant.has("challans.view")) return "redirect";
  const ok = route.anyOf.length === 0 || route.anyOf.some((p) => grant.has(p));
  // kishan drives no truck: without "See all trips" every trip page is someone else's.
  if (ok && /^\/trips\/\d+/.test(path)) return grant.has("trips.all");
  return ok;
}

/** Links to files a screen offers (bill photos, backups, exports) under the API table's rules. */
function apiPattern(path: string): (typeof APIS)[number] | undefined {
  if (/^\/api\/bill\/\d+$/.test(path)) return APIS.find((a) => a.url === "/api/bill/1");
  if (/^\/api\/backup\/\d+$/.test(path)) return APIS.find((a) => a.url === "/api/backup/1");
  if (/^\/api\/export\/[a-z-]+$/.test(path)) {
    return APIS.find((a) => a.url === path) ?? APIS.find((a) => a.url === "/api/export/gst");
  }
  return undefined;
}

const LINK = /<a\b[^>]*\shref="(\/[^"]*)"/g;

/**
 * Each grantable permission on its own, plus pairs whose screens show each other's data: the work
 * board with trips but not every truck (Home listed every truck before, 2026-11-29).
 */
const GRANTS: Permission[][] = [
  ...PERMISSIONS.filter(isGrantable).map((k) => [k]),
  ["challans.view", "trips.view"],
  ["reports.view", "trips.view"],
];

test("each permission on its own opens exactly its screens, and shows no other links", async ({
  browser,
}) => {
  test.setTimeout(20 * 60_000);
  const { page: adminUi, req: admin } = await adminPage(browser);
  const helperRole = await roleIdOf(admin, "Helper");
  const urls = await collectUrls(admin);
  const adminOpen: string[] = [];
  for (const u of urls) if ((await status(admin, u)) === 200) adminOpen.push(u);

  const kishanContext = await browser.newContext();
  const kishan = await signIn(await kishanContext.newPage(), "kishan");

  const wrong: string[] = [];
  try {
    for (const keys of GRANTS) {
      const grant = new Set(completeGrant(keys));
      await saveRole(adminUi, helperRole, keys);
      const label = `[${[...grant].join(" + ")}]`;
      for (const url of adminOpen) {
        const want = opens(grant, url);
        if (want === "unknown") {
          wrong.push(`${label} ${url}: not in the access table`);
          continue;
        }
        const res = await kishan.get(url, { maxRedirects: 0 });
        const got = res.status();
        const expected = want === "redirect" ? 307 : want ? 200 : 404;
        if (got !== expected) wrong.push(`${label} ${url}: got ${got}, want ${expected}`);
        if (got !== 200) continue;
        const html = await res.text();
        for (const [, raw] of html.matchAll(LINK)) {
          const href = (raw ?? "").replaceAll("&amp;", "&");
          const may = opens(grant, href);
          if (may === false || may === "unknown") {
            wrong.push(`${label} ${url} links to ${href} (${may === false ? "closed" : "unknown"})`);
          }
        }
      }
      for (const api of APIS) {
        const got = await status(kishan, api.url);
        const ok = opens(grant, api.url) === true;
        if (ok ? got === 401 || got === 403 : got !== 403) {
          wrong.push(`${label} ${api.url}: got ${got}, want ${ok ? "not 401/403" : 403}`);
        }
      }
    }
  } finally {
    await saveRole(adminUi, helperRole, DEFAULT_ROLE_PERMISSIONS.helper);
    await kishanContext.close();
  }
  expect([...new Set(wrong)]).toEqual([]);
});

test("a revoke applies on the driver's next tap, and a grant gives it back", async ({ browser }) => {
  const { page: adminUi, req: admin } = await adminPage(browser);
  const driverRole = await roleIdOf(admin, "Driver");
  const context = await browser.newContext();
  const ramesh = await context.newPage();
  await signIn(ramesh, "ramesh");
  expect((await ramesh.goto("/trips"))?.status()).toBe(200);
  const own = await ramesh.locator('a[href^="/trips/"]').first().getAttribute("href");
  expect(own).toMatch(/^\/trips\/\d+$/);
  try {
    // Without "View trips" the driver keeps nothing (each action needs it).
    await saveRole(adminUi, driverRole, []);
    expect((await ramesh.goto("/trips"))?.status()).toBe(404);
    expect((await ramesh.goto(own ?? "/trips"))?.status()).toBe(404);

    await saveRole(adminUi, driverRole, ["trips.view"]);
    expect((await ramesh.goto(own ?? "/trips"))?.status()).toBe(200);
    // View only: the trip's next-step button (left / arrived) is gone.
    await expect(ramesh.locator('button[name="action"]')).toHaveCount(0);
  } finally {
    await saveRole(adminUi, driverRole, DEFAULT_ROLE_PERMISSIONS.driver);
    await context.close();
  }
});
