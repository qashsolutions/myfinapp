import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { readyAccount } from "../e2e/helpers.ts";

/**
 * The timeline evaluation (owner, November 29, 2026: "how the screens will look on day 1 after
 * connect, day 15, 30 and every month until year 5 … no user will like a shoddy app when they
 * are paying money").
 *
 * One made-up person (services/api/tests/e2e_persona.py), seen at day 0 (First look), day 1, 15,
 * 30 and every month to month 60 after linking their bank. Each checkpoint is its own test: a
 * fresh device and account whose bank was linked that long ago, so the device holds a year of
 * history from before the link plus everything since, as syncing over time would have left it.
 * Today is the real today: nothing fakes the browser's clock (a faked clock stalls the app's
 * own updates, which no person ever sees). The person confirms what First look found, as most
 * would. Every analysis screen is screenshotted and checked: nothing broken, no NaN or
 * "undefined", no sideways scroll, nothing stuck on "Working it out…", no long paragraphs, how
 * long each screen takes to settle, and console errors.
 *
 * `pnpm -C apps/web audit:timeline` (local only). Output in e2e-audit/.output/timeline: a JPEG
 * per screen per checkpoint and results.json. TIMELINE_MONTHS=12 stops at a year.
 */

const API = `http://127.0.0.1:${process.env.E2E_API_PORT ?? "8100"}`;
const OUT = join(process.env.AUDIT_OUT ?? join(import.meta.dirname, ".output"), "timeline");
const MONTHS = Number(process.env.TIMELINE_MONTHS ?? "60");
const RESULTS = join(OUT, "results.json");

const SCREENS: Array<[string, string]> = [
  ["home", "/"],
  ["money", "/money"],
  ["transactions", "/money?view=transactions"],
  ["next30", "/forecast"],
  ["insights", "/insights"],
  ["bills", "/bills"],
  ["subscriptions", "/subscriptions"],
  ["debt", "/bills?tab=debt"],
  ["credit", "/credit-habits"],
  ["networth", "/net-worth"],
  ["streaks", "/goals?tab=streaks"],
  ["month", "/month-review"],
  ["whatif", "/what-if"],
  ["later", "/insights/later"],
  ["recap", "/recap"],
  ["path", "/path"],
];

function iso(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** The link day for a checkpoint `days` days or `months` months ago. */
function ago(days: number, months = 0): string {
  const d = new Date();
  d.setHours(12, 0, 0, 0);
  if (months) {
    const day = d.getDate();
    d.setDate(1);
    d.setMonth(d.getMonth() - months);
    const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
    d.setDate(Math.min(day, last));
  }
  d.setDate(d.getDate() - days);
  return iso(d);
}

const CHECKPOINTS: Array<{ name: string; link: string }> = [
  { name: "d000", link: ago(0) },
  { name: "d001", link: ago(1) },
  { name: "d015", link: ago(15) },
  { name: "d030", link: ago(30) },
];
for (let m = 2; m <= MONTHS; m++)
  CHECKPOINTS.push({ name: `m${String(m).padStart(2, "0")}`, link: ago(0, m) });

function record(r: Record<string, unknown>) {
  mkdirSync(OUT, { recursive: true });
  const all = existsSync(RESULTS) ? (JSON.parse(readFileSync(RESULTS, "utf8")) as unknown[]) : [];
  all.push(r);
  writeFileSync(RESULTS, JSON.stringify(all, null, 1));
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

/** Wait until nothing on the screen still says it is working; how long that took. */
async function settle(page: Page): Promise<{ ms: number; stuck: boolean }> {
  const t0 = Date.now();
  await page.locator("main").first().waitFor({ timeout: 20_000 });
  const busy = page.getByText(/Working it out…|Loading…|Checking…/);
  let stuck = false;
  try {
    await expect(busy).toHaveCount(0, { timeout: 15_000 });
  } catch {
    stuck = true;
  }
  await page.waitForTimeout(400); // charts measure their box once laid out
  return { ms: Date.now() - t0, stuck };
}

async function check(page: Page) {
  return page.evaluate(() => {
    const main = (document.querySelector("main") ?? document.body) as HTMLElement;
    const text = main.innerText ?? "";
    const visible = (el: Element) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    };
    const bad = text.match(/\bNaN\b|\bundefined\b|Infinity|\$-\d|\bnull\b|\[object /g) ?? [];
    const long = [...main.querySelectorAll("p, li")]
      .filter(visible)
      .map((p) => (p.textContent ?? "").trim())
      .filter((t) => t.split(/\s+/).length > 22)
      .map((t) => t.slice(0, 90));
    return {
      crash: /Something went wrong/.test(text),
      bad: [...new Set(bad)],
      sideways: document.documentElement.scrollWidth > window.innerWidth + 1,
      long,
      words: [...main.querySelectorAll(".word, .insight-card__word")].filter(visible).length,
      chars: text.length,
    };
  });
}

for (const cp of CHECKPOINTS) {
  test(`timeline ${cp.name}: linked ${cp.link}`, async ({ page, request }) => {
    const consoleErrors: string[] = [];
    page.on("console", (m) => {
      if (m.type() === "error") consoleErrors.push(m.text().slice(0, 160));
    });
    const today = ago(0);
    const email = await readyAccount(page, `tl${cp.name}`, "Connected");
    await request.post(`${API}/__e2e/grant`, { data: { email, plan: "connected" } });
    const started = await request.post(`${API}/__e2e/persona`, {
      data: { link_day: cp.link, as_of: today },
    });
    const rows = (await started.json()).rows as number;

    // The link: Reading your year, then First look, where the person confirms what was found.
    await hostedLink(page);
    await page.goto("/me/linking");
    await page.getByRole("button", { name: "Connect a bank or card" }).click();
    // Before you link (December 6, 2026): tick the terms, then continue
    await page.getByRole("checkbox", { name: /I allow Qash to read the accounts/ }).check();
    await page.getByRole("button", { name: "Continue to your bank" }).click();
    const stepUp = page.getByRole("dialog", { name: "Confirm it's you" });
    const plaid = page.getByRole("link", { name: "Continue to Qash" });
    await expect(stepUp.or(plaid)).toBeVisible({ timeout: 30_000 });
    if (await stepUp.isVisible())
      await stepUp.getByRole("button", { name: /^Confirm with/ }).click();
    await plaid.click();
    await expect(page.getByRole("heading", { level: 1, name: "Your first look" })).toBeVisible({
      timeout: 180_000,
    });
    mkdirSync(join(OUT, cp.name), { recursive: true });
    await settle(page);
    if (cp.name === "d000") {
      await page.screenshot({
        path: join(OUT, cp.name, "firstlook.jpg"),
        fullPage: true,
        type: "jpeg",
        quality: 60,
      });
      record({
        checkpoint: cp.name,
        link: cp.link,
        screen: "firstlook",
        rows,
        ...(await check(page)),
      });
    }
    const confirm = page.getByRole("button", { name: "Confirm all" });
    if (await confirm.isVisible()) {
      await confirm.click();
      // Done when the button has gone, not merely turned into "Confirming…".
      await expect(page.getByRole("button", { name: /Confirm all|Confirming/ })).toHaveCount(0, {
        timeout: 120_000,
      });
      if (cp.name === "d000")
        await page.screenshot({
          path: join(OUT, cp.name, "firstlook-confirmed.jpg"),
          fullPage: true,
          type: "jpeg",
          quality: 60,
        });
    }
    await page.getByRole("button", { name: "See my Home" }).click();

    for (const [name, path] of SCREENS) {
      consoleErrors.length = 0;
      await page.goto(path);
      const timing = await settle(page);
      const result = await check(page);
      await page.screenshot({
        path: join(OUT, cp.name, `${name}.jpg`),
        fullPage: true,
        type: "jpeg",
        quality: 55,
      });
      record({
        checkpoint: cp.name,
        link: cp.link,
        screen: name,
        rows,
        ...timing,
        ...result,
        console: [...consoleErrors],
      });
    }
  });
}
