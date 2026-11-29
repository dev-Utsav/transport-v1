import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";

/**
 * "← Back" goes to the screen before this one, also after saves. Seen 2026-11-29: two advances
 * from a person's salary page, then Back said "Advances" and stayed on that person (each save
 * replaces its form with the page it came from, so browser history held that page three times,
 * and the label was read before the trail caught up). Every flow below saves twice, then checks
 * Back by the heading of the screen it should reach.
 */

const heading = (page: Page) => page.locator("main h1");
const backLink = (page: Page) => page.locator("main a[data-back]");

/** Clicks a link (a client navigation, like a tap) and waits for its screen. */
async function open(page: Page, selector: string, lands: RegExp): Promise<void> {
  await page.locator(selector).first().click();
  await expect(page).toHaveURL(lands);
}

/** The first link whose address matches, for rows whose ids differ per run. */
async function openMatching(page: Page, pattern: RegExp): Promise<void> {
  const hrefs = await page
    .locator("main a")
    .evaluateAll((as) => as.map((a) => a.getAttribute("href") ?? ""));
  const href = hrefs.find((h) => pattern.test(h));
  expect(href, `a link matching ${pattern}`).toBeTruthy();
  await page.locator(`main a[href="${href}"]`).first().click();
  await expect(page).toHaveURL(new RegExp(pattern.source.replace(/^\^/, "")));
}

/** Submits the form and waits for the save's redirect (every save lands with `saved=`). */
async function save(page: Page, form: Locator): Promise<void> {
  await form.locator("button[type=submit]").last().click();
  await expect(page).toHaveURL(/[?&]saved=/);
}

/** Back says `title` and goes there. */
async function expectBackTo(page: Page, title: string): Promise<void> {
  await expect(backLink(page)).toHaveText(title);
  await backLink(page).click();
  await expect(heading(page)).toHaveText(title);
}

/**
 * Starts on a list screen after Home, and returns its heading. Opened by address: on a phone
 * these sit under More, not in the bar; the trail records a direct visit the same way.
 */
async function startOn(page: Page, path: string): Promise<string> {
  await page.goto("/");
  await page.goto(path);
  return (await heading(page).textContent())?.trim() ?? "";
}

test.describe("Back after saving twice lands on the screen before", () => {
  test("Salary → person → Give advance ×2", async ({ page }) => {
    const list = await startOn(page, "/salary");
    await openMatching(page, /^\/salary\/\d+\?month=/);
    const person = page.url();
    for (const amount of ["100", "200"]) {
      await open(page, 'a[href^="/salary/advances?staff="]', /\/salary\/advances\?staff=/);
      await page.locator("input[name=amount]").fill(amount);
      await page.locator("form:has(input[name=amount]) button[type=submit]").click();
      await expect(page).toHaveURL(person);
    }
    await expectBackTo(page, list);
  });

  test("Salary → quick advances ×2", async ({ page }) => {
    const list = await startOn(page, "/salary");
    await open(page, 'main a[href="/salary/advances"]', /\/salary\/advances$/);
    for (const amount of ["150", "250"]) {
      await page.locator("select[name=staffId]").selectOption({ index: 1 });
      await page.locator("input[name=amount]").fill(amount);
      await page.locator("form:has(input[name=amount]) button[type=submit]").click();
      await expect(page).toHaveURL(/saved=/);
    }
    await expectBackTo(page, list);
  });

  test("Parties → party → Record payment ×2", async ({ page }) => {
    const list = await startOn(page, "/vendors");
    await openMatching(page, /^\/vendors\/\d+$/);
    const party = new URL(page.url()).pathname;
    for (const amount of ["10", "20"]) {
      await open(page, 'main a[href^="/payments/new?vendor="]', /\/payments\/new\?/);
      await page.locator("input[name=amount]").fill(amount);
      await save(page, page.locator("form:has(input[name=amount])"));
      await expect(page).toHaveURL(new RegExp(`${party}\\?`));
    }
    await expectBackTo(page, list);
  });

  test("Parties → party → Edit ×2", async ({ page }) => {
    const list = await startOn(page, "/vendors");
    await openMatching(page, /^\/vendors\/\d+$/);
    for (let i = 0; i < 2; i += 1) {
      await open(page, 'main a[href$="/edit"]', /\/vendors\/\d+\/edit$/);
      await save(page, page.locator("form:has(input[name=name])"));
      await expect(page).toHaveURL(/\/vendors\/\d+\?saved=1$/);
    }
    await expectBackTo(page, list);
  });

  test("Challans → challan → Edit ×2", async ({ page }) => {
    const list = await startOn(page, "/challans");
    await openMatching(page, /^\/challans\/\d+$/);
    for (let i = 0; i < 2; i += 1) {
      await open(page, 'main a[href$="/edit"]', /\/challans\/\d+\/edit$/);
      await save(page, page.locator("main form").last());
      await expect(page).toHaveURL(/\/challans\/\d+\?saved=1$/);
    }
    await expectBackTo(page, list);
  });

  test("Trips → trip → Edit ×2", async ({ page }) => {
    const list = await startOn(page, "/trips");
    await openMatching(page, /^\/trips\/\d+$/);
    for (let i = 0; i < 2; i += 1) {
      await open(page, 'main a[href$="/edit"]', /\/trips\/\d+\/edit$/);
      await save(page, page.locator("form:has(input[name=toPlace])"));
      await expect(page).toHaveURL(/\/trips\/\d+\?saved=1$/);
    }
    await expectBackTo(page, list);
  });

  test("Salary → person → Edit staff ×2", async ({ page }) => {
    const list = await startOn(page, "/salary");
    await openMatching(page, /^\/salary\/\d+\?month=/);
    for (let i = 0; i < 2; i += 1) {
      await open(page, 'main a[href^="/salary/staff/"]', /\/salary\/staff\/\d+$/);
      await save(page, page.locator("form:has(input[name=name])"));
      await expect(page).toHaveURL(/\/salary\/\d+\?saved=1$/);
    }
    await expectBackTo(page, list);
  });

  test("Settings → Users → user ×2", async ({ page }) => {
    const settings = await startOn(page, "/settings");
    await open(page, 'main a[href="/settings/users"]', /\/settings\/users$/);
    const users = (await heading(page).textContent())?.trim() ?? "";
    for (let i = 0; i < 2; i += 1) {
      await openMatching(page, /^\/settings\/users\/\d+$/);
      await save(page, page.locator("form:has(input[name=login])"));
      await expect(page).toHaveURL(/\/settings\/users\?saved=1$/);
    }
    await expect(heading(page)).toHaveText(users);
    await expectBackTo(page, settings);
  });

  test("Settings → Roles → role ×2", async ({ page }) => {
    await startOn(page, "/settings");
    await open(page, 'main a[href="/settings/roles"]', /\/settings\/roles$/);
    const roles = (await heading(page).textContent())?.trim() ?? "";
    await openMatching(page, /^\/settings\/roles\/[2-9]\d*$/);
    for (let i = 0; i < 2; i += 1) {
      await save(page, page.locator("form:has(input[name=permission])"));
      await expect(page).toHaveURL(/\/settings\/roles\/\d+\?saved=1$/);
    }
    await expectBackTo(page, roles);
  });

  test("Settings → Trucks → edit a truck ×2", async ({ page }) => {
    const settings = await startOn(page, "/settings");
    await open(page, 'main a[href="/settings/trucks"]', /\/settings\/trucks$/);
    for (let i = 0; i < 2; i += 1) {
      await openMatching(page, /^\/settings\/trucks\?edit=\d+$/);
      await save(page, page.locator("form:has(input[name=number])"));
      await expect(page).toHaveURL(/\/settings\/trucks\?saved=1$/);
    }
    await expectBackTo(page, settings);
  });
});
