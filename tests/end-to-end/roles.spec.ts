import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

import { E2E_PASSWORD } from "@/playwright.config";

/** Each role signs in fresh (not the admin session) and sees only its own doors. */
test.use({ storageState: { cookies: [], origins: [] } });
// Room for signIn to wait out the app's sign-in limit once (61 s), see signIn below.
test.describe.configure({ timeout: 150_000 });

async function signIn(page: Page, login: string) {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    await page.goto("/login");
    await page.getByLabel("Login name").fill(login);
    await page.getByLabel("Password").fill(E2E_PASSWORD);
    await page.getByRole("button", { name: "Open the desk" }).click();
    // The suite signs the same demo logins in often; the app allows 5 a minute per name (on
    // purpose). Wait the minute out once instead of failing on the app's own protection.
    const limited = page.getByText("Too many tries");
    await expect(page.getByRole("alert").or(page.locator("main h1")).first()).toBeVisible();
    if (attempt === 0 && (await limited.isVisible())) {
      await page.waitForTimeout(61_000);
      continue;
    }
    break;
  }
  await expect(page).not.toHaveURL(/\/login/);
}

test("a driver lands on their own trips and can't open the office screens", async ({ page }) => {
  await signIn(page, "ramesh");
  await expect(page).toHaveURL(/\/trips$/);
  // Sample data: Ramesh drives exactly one trip.
  await expect(page.locator('a[href^="/trips/"]')).toHaveCount(1);
  const own = await page.locator('a[href^="/trips/"]').first().getAttribute("href");
  for (const closed of ["/vendors", "/challans", "/salary", "/reports", "/settings/users"]) {
    const res = await page.goto(closed);
    expect(res?.status(), closed).toBe(404);
  }
  // Someone else's trip is "not found", their own opens.
  const others = ["/trips/1", "/trips/2", "/trips/3"].filter((p) => p !== own);
  expect((await page.goto(others[0] ?? "/trips/99"))?.status()).toBe(404);
  expect((await page.goto(own ?? "/"))?.status()).toBe(200);
  await expect(page.getByText("Profit")).toHaveCount(0);
});

test("a helper sees trips and parcels, no salary or settings", async ({ page }) => {
  await signIn(page, "kishan");
  await expect(page).toHaveURL(/\/$/);
  // Home shows the work board, but no money, no parties and no buttons to screens they can't open.
  await expect(page.getByText("Collected today")).toHaveCount(0);
  await expect(page.getByText("Spent today")).toHaveCount(0);
  await expect(page.getByText("Payment reminders")).toHaveCount(0);
  await expect(page.locator('a[href^="/vendors"], a[href^="/challans/new"]')).toHaveCount(0);
  expect((await page.goto("/trips"))?.status()).toBe(200);
  expect((await page.goto("/salary"))?.status()).toBe(404);
  expect((await page.goto("/settings/trucks"))?.status()).toBe(404);
});

test("everyone has Settings with Change password, and only their own sections", async ({
  browser,
}) => {
  test.setTimeout(150_000);
  for (const login of ["admin", "neha", "ramesh", "kishan"]) {
    const page = await browser.newPage();
    await signIn(page, login);
    expect((await page.goto("/settings"))?.status(), login).toBe(200);
    // In the menu for everyone (sidebar on desktop, More on a phone).
    await expect(page.locator('a[href="/settings"]').first()).toBeAttached();
    const change = page.locator('main a[href="/account/password"]');
    await expect(change, login).toBeVisible();
    // The tour walks every module, so only the admin is offered it.
    await expect(page.getByRole("button", { name: /take the tour/i }), login).toHaveCount(
      login === "admin" ? 1 : 0,
    );
    if (login === "ramesh" || login === "kishan") {
      // A driver or helper sees language and their password: no office sections.
      await expect(page.getByRole("heading", { name: "Business details" })).toHaveCount(0);
      await expect(page.getByRole("heading", { name: "Users and roles" })).toHaveCount(0);
      await expect(page.getByRole("heading", { name: "Backup" })).toHaveCount(0);
      await expect(page.locator('main a[href^="/settings/"]')).toHaveCount(0);
    }
    await change.click();
    await expect(page).toHaveURL(/\/account\/password$/);
    await expect(page.getByLabel(/current password/i)).toBeVisible();
    await page.close();
  }
});

test("office can't open users or salary, but manages trucks", async ({ page }) => {
  await signIn(page, "neha");
  expect((await page.goto("/settings/users"))?.status()).toBe(404);
  expect((await page.goto("/salary"))?.status()).toBe(404);
  expect((await page.goto("/settings/trucks"))?.status()).toBe(200);
});

test("change history (who changed what) is the admin's by default", async ({ browser }) => {
  test.setTimeout(150_000);
  // Found 2026-11-29: audit.view was checked nowhere, so anyone who could open a record saw it.
  // The admin's saved session (auth.setup.ts): signing in again can hit the login rate limit.
  const admin = await browser.newPage({
    javaScriptEnabled: false,
    storageState: ".data/e2e-results/session.json",
  });
  await admin.goto("/challans/new");
  await admin.locator("select[name=senderId]").selectOption({ index: 2 });
  await admin.locator("select[name=receiverId]").selectOption({ index: 3 });
  await admin.locator("input[name=fromPlace]").fill("Kadodara");
  await admin.locator("input[name=toPlace]").fill("Surat");
  await admin.locator("input[name=packages]").fill("2");
  await admin.locator("input[name=freight]").fill("900");
  await admin.locator("input[name=payType][value=to_pay]").check({ force: true });
  await admin.locator("input[name=gstMode][value=none]").check({ force: true });
  await admin.locator("form button[type=submit]").last().click();
  await expect(admin).toHaveURL(/\/challans\/\d+\?saved=1$/);
  const challan = new URL(admin.url()).pathname;
  await expect(admin.getByText(/^Change history · \d+/)).toBeVisible();

  const office = await browser.newPage();
  await signIn(office, "neha");
  expect((await office.goto(challan))?.status()).toBe(200);
  await expect(office.getByText("Surat").first()).toBeVisible();
  await expect(office.getByText(/^Change history/)).toHaveCount(0);
  await admin.close();
  await office.close();
});
