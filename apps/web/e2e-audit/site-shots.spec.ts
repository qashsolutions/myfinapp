import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { readyAccount } from "../e2e/helpers.ts";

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
  }
});
