import { expect, type Page, test } from "@playwright/test";
import { readyAccount } from "./helpers.ts";

/**
 * Bank and card linking end to end (Phase 3, chunks 3.2–3.5) on a Connected trial, against the
 * fake Plaid the e2e API runs (services/api/tests/e2e_app.py): Hosted Link and back, the first
 * sync into Money in & out, card details on Debt payoff, the bank asking for a sign-in again and
 * Sign in again, then Disconnect keeping the accounts and entries. Plaid's access token never
 * reaches the device.
 */

const API = `http://127.0.0.1:${process.env.E2E_API_PORT ?? "8100"}`;
const BANK = "First Platypus Bank";

/** Plaid's Hosted Link page, answered here: the person links the bank and is sent back. */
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

test("@phone linking: connect through Hosted Link, transactions and card details arrive, sign in again, disconnect", async ({
  page,
  request,
}) => {
  const responses: string[] = [];
  page.on("response", async (r) => {
    if (r.url().includes("/api/linking")) responses.push(await r.text().catch(() => ""));
  });
  await hostedLink(page);
  await readyAccount(page, "link", "Connected");

  // Connect: what linking reads and never reads, then Plaid's page, then back.
  await page.goto("/me/linking");
  await expect(page.getByText("It can never move money.")).toBeVisible();
  await page.getByRole("button", { name: "Connect a bank or card" }).click();
  // Before you link (December 6, 2026): tick the terms, then continue
  await page.getByRole("checkbox", { name: /I allow Qash to read the accounts/ }).check();
  await page.getByRole("button", { name: "Continue to your bank" }).click();
  await page.getByRole("link", { name: "Continue to Qash" }).click();

  // The first link opens First look (owner, November 29, 2026): a word, a line, a picture.
  await expect(page.getByRole("heading", { level: 1, name: "Your first look" })).toBeVisible({
    timeout: 20_000,
  });
  await expect(page.getByText(`${BANK} linked`)).toBeVisible();
  const due = page.getByRole("region", { name: "Card ••3333" });
  await expect(due.getByText("Due")).toBeVisible();
  // $412.00 carried at 24.99% for a month: $8.58, from credit.month_interest.
  await expect(due.getByText(/pay it all, skip \$8\.58 interest/)).toBeVisible();
  await page.getByRole("button", { name: "See my Home" }).click();
  await expect(page).toHaveURL(/\/$/);
  await page.goto("/me/linking");
  await expect(page.getByText(BANK)).toBeVisible();
  await expect(page.getByText(/Plaid Checking ••0000/)).toBeVisible();

  // Connections (December 8, 2026) lists the bank with what it reads and sends.
  await page.goto("/me/connections");
  await expect(page.getByText(BANK).first()).toBeVisible();
  await expect(page.getByText(/Reads: transactions and balances/).first()).toBeVisible();
  await page.screenshot({ path: test.info().outputPath("connections.png"), fullPage: true });

  // The transactions are entries on this device.
  await page.goto("/money?view=transactions");
  await expect(page.getByText(/PLATYPUS COFFEE/i).first()).toBeVisible();
  await expect(page.getByText(/RIVERSIDE GROCERY/i).first()).toBeVisible();

  // The card's details: the due date ten days out, the APR, the minimum.
  await page.goto("/bills?tab=debt");
  const card = page.getByRole("article", { name: "Plaid Credit Card ••3333" });
  await expect(card).toBeVisible({ timeout: 20_000 });
  await expect(card.getByText("Due in 10 days")).toBeVisible();
  await expect(card.getByText("24.99%")).toBeVisible();

  // The bank asks for a sign-in again; the next check shows Sign in again, which fixes it.
  expect((await request.post(`${API}/__e2e/plaid/login_required`)).ok()).toBe(true);
  await page.goto("/me/linking");
  await page.getByRole("button", { name: "Refresh now" }).click();
  const signInAgain = page.getByRole("button", { name: "Sign in again" });
  await expect(signInAgain).toBeVisible();
  // Connections says so first, under Needs attention.
  await page.goto("/me/connections");
  await expect(page.getByText("Needs attention")).toBeVisible();
  await expect(page.getByRole("button", { name: "Sign in again" })).toBeVisible();
  await page.screenshot({
    path: test.info().outputPath("connections-attention.png"),
    fullPage: true,
  });
  await page.goto("/me/linking");
  await signInAgain.click();
  await page.getByRole("link", { name: "Continue to Qash" }).click();
  await expect(page.getByText(`${BANK} is linked.`)).toBeVisible();
  await page.getByRole("button", { name: "Done" }).click();
  await expect(page.getByRole("button", { name: "Sign in again" })).toBeHidden();
  await page.getByRole("button", { name: "Refresh now" }).click();
  await expect(page.getByRole("status").filter({ hasText: /Up to date|new/ })).toBeVisible();

  // Disconnect: the connection goes, the accounts and entries stay.
  await page.getByRole("button", { name: "Disconnect" }).click();
  await page
    .getByRole("dialog", { name: `Disconnect ${BANK}?` })
    .getByRole("button", { name: "Disconnect" })
    .click();
  await expect(
    page.getByText(`${BANK} is disconnected. Its accounts and entries stay on this device.`),
  ).toBeVisible();
  await page.goto("/money?view=transactions");
  await expect(page.getByText(/PLATYPUS COFFEE/i).first()).toBeVisible();

  // Plaid's access token stays on the server, sealed.
  expect(responses.length).toBeGreaterThan(0);
  for (const body of responses) expect(body).not.toContain("access-sandbox");
});

test("@phone a bank's new card is offered, added through Plaid on the same bank, and Not now holds", async ({
  page,
  request,
}) => {
  await hostedLink(page);
  await readyAccount(page, "newacct", "Connected");
  await page.goto("/me/linking");
  await page.getByRole("button", { name: "Connect a bank or card" }).click();
  // Before you link (December 6, 2026): tick the terms, then continue
  await page.getByRole("checkbox", { name: /I allow Qash to read the accounts/ }).check();
  await page.getByRole("button", { name: "Continue to your bank" }).click();
  await page.getByRole("link", { name: "Continue to Qash" }).click();
  await page.getByRole("button", { name: "See my Home" }).click(); // the first link's First look
  await page.goto("/me/linking");
  const offer = page.getByRole("group", { name: `New accounts at ${BANK}` });
  await expect(page.getByText(BANK)).toBeVisible();
  await expect(offer).toBeHidden(); // nothing new yet

  // Plaid says the person opened a card at the same bank: offered, then Not now hides it.
  const hook = await request.post(`${API}/__e2e/plaid/new_accounts`);
  expect((await hook.json()).outcome).toBe("new_accounts");
  await page.reload();
  await expect(offer).toBeVisible();
  await offer.getByRole("button", { name: "Not now" }).click();
  await expect(offer).toBeHidden();
  await page.reload();
  await expect(offer).toBeHidden();

  // It comes back only with the next news; Add them goes through Plaid on the same bank.
  await request.post(`${API}/__e2e/plaid/new_accounts`);
  await page.reload();
  await offer.getByRole("button", { name: "Add them" }).click();
  await page.getByRole("link", { name: "Continue to Qash" }).click();
  await expect(page.getByText(`${BANK} is linked.`)).toBeVisible();
  await expect(page.getByText("Plaid Rewards Card ••4444")).toBeVisible();
  await page.getByRole("button", { name: "Done" }).click();
  await expect(offer).toBeHidden();
  await expect(page.getByRole("button", { name: "Disconnect" })).toHaveCount(1); // one bank
});
