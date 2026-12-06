import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { newEmail, readyAccount, setName, signUp } from "../e2e/helpers.ts";

/**
 * The website's app screens (owner, December 2, 2026: "show some of our app screens (in phone
 * width mode) so users get a visual of what they are getting"). Never a real account: the
 * made-up person of the timeline audit (services/api/tests/e2e_persona.py), a year after they
 * linked their bank, photographed at iPhone width in light mode.
 *
 * `pnpm -C apps/web shots:site` (local only), then copy the chosen JPEGs from
 * e2e-audit/.output/site into apps/site/public/screens.
 */

const API = `http://127.0.0.1:${process.env.E2E_API_PORT ?? "8100"}`;
const OUT = join(process.env.AUDIT_OUT ?? join(import.meta.dirname, ".output"), "site");

const SHOTS: Array<[string, string]> = [
  ["home", "/"],
  ["money", "/money"],
  ["next30", "/forecast"],
  ["debt", "/bills?tab=debt"],
  ["insights", "/insights"],
  ["goals", "/goals"],
  ["review", "/month-review"],
  ["credit", "/credit-habits"],
  ["subscriptions", "/subscriptions"],
];

function iso(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

async function hostedLink(page: Page) {
  await page.route("https://hosted.plaid.example/**", (route) => {
    const back = new URL(route.request().url()).searchParams.get("return") ?? "/";
    return route.fulfill({
      status: 200,
      contentType: "text/html",
      body: `<!doctype html><title>Plaid (test)</title><a href="${back}">Continue to Qash</a>`,
    });
  });
}

test("website screens: a made-up person a year after linking", async ({ page, request }) => {
  // A month well under way (the 24th of last month), so "this month" shows pay as well as
  // bills; the page's clock is set to that day, which is fine for still pictures.
  const today = new Date();
  today.setDate(1);
  today.setMonth(today.getMonth() - 1);
  today.setDate(24);
  today.setHours(12, 0, 0, 0);
  const link = new Date(today);
  link.setMonth(link.getMonth() - 12);
  const email = await readyAccount(page, "shots", "Connected");
  await request.post(`${API}/__e2e/grant`, { data: { email, plan: "connected" } });
  await request.post(`${API}/__e2e/persona`, { data: { link_day: iso(link), as_of: iso(today) } });

  await hostedLink(page);
  await page.goto("/me/linking");
  await page.getByRole("button", { name: "Connect a bank or card" }).click();
  // Before you link (December 6, 2026): tick the terms, then continue
  await page.getByRole("checkbox", { name: /I allow Qash to read the accounts/ }).check();
  await page.getByRole("button", { name: "Continue to your bank" }).click();
  const stepUp = page.getByRole("dialog", { name: "Confirm it's you" });
  const plaid = page.getByRole("link", { name: "Continue to Qash" });
  await expect(stepUp.or(plaid)).toBeVisible({ timeout: 30_000 });
  if (await stepUp.isVisible()) await stepUp.getByRole("button", { name: /^Confirm with/ }).click();
  await plaid.click();
  await expect(page.getByRole("heading", { level: 1, name: "Your first look" })).toBeVisible({
    timeout: 180_000,
  });
  mkdirSync(OUT, { recursive: true });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: join(OUT, "firstlook.jpg"), type: "jpeg", quality: 82 });
  const confirm = page.getByRole("button", { name: "Confirm all" });
  if (await confirm.isVisible()) {
    await confirm.click();
    await expect(page.getByRole("button", { name: /Confirm all|Confirming/ })).toHaveCount(0, {
      timeout: 120_000,
    });
  }
  await page.getByRole("button", { name: "See my Home" }).click();
  // Signed up and linked on the real clock (the server dates the trial); the pictures then
  // read the device as of that day.
  await page.clock.setFixedTime(today);
  // Three jars with money in them, for the Jars tile.
  for (const [name, target, saved] of [
    ["Travel", "2000", "1240"],
    ["Rainy day", "1000", "650"],
    ["New car", "6000", "1800"],
  ] as const) {
    await jar(page, name, target, saved);
  }

  for (const [name, path] of SHOTS) {
    await page.goto(path);
    await page.locator("main").first().waitFor();
    await expect(page.getByText(/Working it out…|Loading…|Checking…/)).toHaveCount(0, {
      timeout: 20_000,
    });
    await page.waitForTimeout(800); // charts measure their box once laid out
    // The first screenful, as a phone shows it: no toasts or install offers over it.
    await page.addStyleTag({
      content: ".moment-toast-region,.install-offer,.update-toast{display:none!important}",
    });
    await page.screenshot({ path: join(OUT, `${name}.jpg`), type: "jpeg", quality: 82 });
    await cards(page, name);
  }

  // The glance tiles.
  await page.goto("/insights");
  const inOut = page.locator("main .sk-card").first();
  await expect(inOut).toContainText("Money in & out", { ignoreCase: true });
  await page.waitForTimeout(800);
  await glance(page, "money", inOut, inOut);

  await page.goto("/forecast");
  const chart = page.locator("main .sk-card").nth(1);
  const legend = chart.locator(".forecast__legend");
  await expect(legend).toBeVisible();
  await page.waitForTimeout(800);
  // The bank's account name and last four stay out of the picture.
  await chart.getByText(/balance, estimated/).evaluate((el) => {
    (el as HTMLElement).style.visibility = "hidden";
  });
  await glance(page, "forecast", chart, legend);

  await page.goto("/goals");
  const notNow = page.getByRole("button", { name: "Not now" });
  if (await notNow.isVisible()) await notNow.click();
  // The top jar as a card, then the other two as rows.
  const top = page
    .locator("main .sk-card")
    .filter({ has: page.getByText("Jar", { exact: true }) })
    .first();
  const more = page.getByRole("list", { name: "More jars in progress" });
  await expect(more.getByRole("listitem")).toHaveCount(2);
  await glance(page, "jars", top, more);

  // How it works: one real picture per step (owner, December 2, 2026). No account name or last
  // four is in any of them.
  await page.goto("/import");
  await glance(
    page,
    "hiw-bring",
    page.locator(".dropzone").first(),
    page.getByText("Read one at a time, on this device. Never uploaded."),
  );

  await page.goto("/money");
  const spent = page.locator("main .sk-card").filter({ has: page.locator(".spend-total__label") });
  await expect(spent).toBeVisible();
  await page.waitForTimeout(800);
  await glance(page, "hiw-see", spent, spent.getByText("Transport", { exact: true }), 44);

  await page.goto("/forecast");
  const upcoming = page.locator("main .sk-card").filter({ hasText: "Upcoming" }).first();
  await expect(upcoming).toBeVisible();
  await glance(
    page,
    "hiw-ahead",
    upcoming,
    upcoming.getByText("from your pay settings").first(),
    14,
  );

  await page.goto("/goals");
  await top.click();
  await expect(page).toHaveURL(/\/goals\/[0-9a-f-]{36}$/);
  const jarCards = page.locator("main .sk-card");
  await expect(jarCards.nth(1)).toBeVisible();
  await page.waitForTimeout(800);
  await glance(page, "hiw-save", jarCards.nth(0), jarCards.nth(1));
});

async function jar(page: Page, name: string, target: string, saved: string) {
  await page.goto("/goals/new");
  await page.getByRole("button", { name: "Change what it's for" }).click();
  const what = page.getByRole("dialog", { name: "What's it for?" });
  await what.getByLabel("Or name your own").fill(name);
  await what.getByRole("button", { name: "Use this" }).click();
  await page.getByRole("button", { name: "Change amount" }).click();
  const amount = page.getByRole("dialog", { name: "How much?" });
  await amount.getByLabel("Or any amount").fill(target);
  await amount.getByRole("button", { name: "Use this" }).click();
  await page.getByRole("button", { name: "Create jar" }).click();
  await expect(page).toHaveURL(/\/goals\/[0-9a-f-]{36}$/);
  await page.getByLabel("Other amount").fill(saved);
  await page.getByRole("button", { name: "Log", exact: true }).click();
  await expect(page.getByRole("region", { name: "Recent" })).toBeVisible();
}

/**
 * One tile for the website's "Everything at a glance": the screen from the top of `from` to the
 * bottom of `to`, the tab bar hidden. Nothing names an account or a person's email.
 */
async function glance(page: Page, file: string, from: Locator, to: Locator, below = 12) {
  await page.addStyleTag({ content: "nav{display:none!important}" });
  // The tile's top at the top of the screen, so all of it is in the picture.
  await from.evaluate((el) => el.scrollIntoView({ block: "start" }));
  await page.waitForTimeout(300);
  const a = await from.boundingBox();
  const b = await to.boundingBox();
  if (!a || !b) throw new Error(`nothing to photograph for ${file}`);
  const pad = 12;
  const x = Math.max(0, Math.min(a.x, b.x) - pad);
  const right = Math.max(a.x + a.width, b.x + b.width) + pad;
  // From the top of `from` to the bottom of `to`.
  const top = a.y - pad;
  const bottom = b.y + b.height + below;
  await page.screenshot({
    path: join(OUT, `glance-${file}.png`),
    clip: { x, y: top, width: right - x, height: bottom - top },
  });
}

/** The first few cards on a screen on their own, for the website's "at a glance" tiles. */
async function cards(page: Page, name: string) {
  // The tab bar floats over the bottom of the screen; a card on its own never shows it.
  await page.addStyleTag({ content: "nav{display:none!important}" });
  const all = page.locator("main .sk-card");
  const n = Math.min(await all.count(), 5);
  for (let i = 0; i < n; i++) {
    const card = all.nth(i);
    if (!(await card.isVisible())) continue;
    await card.screenshot({ path: join(OUT, `${name}-card${i}.png`) });
  }
}

/** One person on a trial with a name others see, ready on Home. Returns their email. */
async function friendFor(page: Page, name: string): Promise<string> {
  const email = newEmail(`shots-${name.toLowerCase()}`);
  await signUp(page, email);
  const radio = page.getByRole("radio", { name: /Private/ });
  await radio.locator("xpath=ancestor::label").click();
  await page.getByRole("button", { name: "Start my 3-day free trial" }).click();
  await page.getByRole("button", { name: "Done for now" }).click();
  await setName(page, name);
  return email;
}

async function post(
  page: Page,
  path: string,
  body: unknown,
): Promise<{ status: number; json: unknown }> {
  return page.evaluate(
    async ([p, b]) => {
      const r = await fetch(p as string, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(b),
      });
      return { status: r.status, json: await r.json().catch(() => null) };
    },
    [path, body] as const,
  );
}

async function addBill(page: Page, amount: string, what: string) {
  await page.getByRole("link", { name: "Add a bill" }).click();
  await page.getByLabel("1 · How much?").fill(amount);
  await page.getByLabel("What's it for?").fill(what);
  await page.getByRole("button", { name: "Add bill" }).click();
  await expect(page.getByRole("region", { name: "Your balance" })).toBeVisible();
}

test("website screens: a split group of three", async ({ browser }) => {
  const opts = {
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    colorScheme: "light" as const,
  };
  const org = await (await browser.newContext(opts)).newPage();
  await readyAccount(org, "shots-org");
  await setName(org, "Jordan");
  await org.goto("/splits");
  await org.getByRole("link", { name: "+ New group" }).click();
  await org.getByLabel("Group name").fill("Lake house");
  const yours = org.getByLabel("Your name, as the group sees it");
  if (await yours.isVisible()) await yours.fill("Jordan");
  await org.getByRole("button", { name: "Create and invite" }).click();
  await expect(org.getByRole("heading", { level: 1, name: "Lake house" })).toBeVisible();
  const gid = new URL(org.url()).pathname.split("/").at(-1) as string;
  await org.keyboard.press("Escape");
  await expect(org.getByRole("dialog", { name: "Invite by email" })).toBeHidden();

  const friends: Page[] = [];
  for (const name of ["Sam", "Alex"]) {
    const friend = await (await browser.newContext(opts)).newPage();
    const email = await friendFor(friend, name);
    const sent = await post(org, `/api/splits/${gid}/invites`, { email, email_again: email });
    expect(sent.status, JSON.stringify(sent.json)).toBe(201);
    const { token } = sent.json as { token: string };
    expect((await post(friend, "/api/splits/invites/accept", { token })).status).toBe(200);
    await friend.goto(`/splits/${gid}`);
    friends.push(friend);
  }
  // The organizer's device hands each friend the group's key when it opens the group.
  await org.goto(`/splits/${gid}`);
  await expect(org.getByRole("list", { name: "People" }).getByRole("listitem")).toHaveCount(3);
  await addBill(org, "186", "Groceries");
  await addBill(org, "96", "Gas");
  await addBill(org, "360", "Boat rental");
  await org.goto(`/splits/${gid}`);
  await expect(org.getByText(/pays you/).first()).toBeVisible();
  await org.waitForTimeout(800);
  await org.addStyleTag({
    content: ".moment-toast-region,.install-offer,.update-toast{display:none!important}",
  });
  mkdirSync(OUT, { recursive: true });
  await org.screenshot({ path: join(OUT, "splits.jpg"), type: "jpeg", quality: 82 });
  await cards(org, "splits");
  await glance(
    org,
    "splits",
    org.getByRole("region", { name: "Your balance" }),
    org.getByText(/Alex pays you/).locator("xpath=ancestor::*[contains(@class,'sk-card')][1]"),
  );
  await org
    .getByRole("region", { name: "Your balance" })
    .screenshot({ path: join(OUT, "splits-balance.png") });

  // The Split bills page (December 3, 2026): a bill split by shares, and a friend's own view.
  const hide = ".moment-toast-region,.install-offer,.update-toast{display:none!important}";
  await org.getByRole("link", { name: "Add a bill" }).click();
  await org.getByLabel("1 · How much?").fill("120");
  await org.getByRole("radio", { name: "Shares" }).check();
  await org.addStyleTag({ content: hide });
  await org.waitForTimeout(500);
  await org.screenshot({ path: join(OUT, "split-add.jpg"), type: "jpeg", quality: 82 });
  const sam = friends[0] as Page;
  await sam.goto(`/splits/${gid}`);
  await expect(sam.getByRole("region", { name: "Your balance" })).toBeVisible();
  await sam.waitForTimeout(800);
  await sam.addStyleTag({ content: hide });
  await sam.screenshot({ path: join(OUT, "split-friend.jpg"), type: "jpeg", quality: 82 });
  for (const f of friends) await f.close();
});
