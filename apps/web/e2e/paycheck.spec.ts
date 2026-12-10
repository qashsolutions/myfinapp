import { expect, test } from "@playwright/test";
import { STUB_A, stubPdf } from "../tests/fixtures/paystubs.ts";
import { fullHome, isoInDays, readyAccount } from "./helpers.ts";

/**
 * Paycheck end to end (owner, December 7, 2026: flows, features and data, negative and
 * destructive too). A made-up statement with an employer paying every 2 weeks; the card found
 * with no setup; a file that isn't a stub refused; a real stub PDF read by pdf.js in Chrome
 * filling the form; the breakdown; a newer stub with one line changed; bad amounts refused by
 * name; everything still there after a reload; and not one paycheck number in any request.
 */
function payrollStatement() {
  const rows = [58, 44, 30, 16, 2].map((d) => `${isoInDays(-d)},EXAMPLE WORKS PAYROLL,"2,140.00"`);
  const csv = [
    "Posting Date,Description,Amount",
    ...rows,
    `${isoInDays(-3)},CORNER MKT #214,-42.17`,
    "",
  ].join("\n");
  return { name: "paychecks.csv", mimeType: "text/csv", buffer: Buffer.from(csv) };
}

test("@phone paycheck: found, a stub PDF read, the breakdown, a newer stub, nothing sent", async ({
  page,
}) => {
  const sent: string[] = [];
  page.on("request", (r) => {
    const body = r.postData();
    if (body) sent.push(`${r.url()} ${body}`);
  });

  await readyAccount(page, "paycheck");
  await page.goto("/import");
  await page.getByLabel(/Choose a statement file/).setInputFiles(payrollStatement());
  await page.getByRole("button", { name: "+ New account" }).click();
  await page.getByLabel("Account name").fill("Pay checking");
  await page.getByRole("button", { name: "Add account" }).click();
  await page.getByRole("button", { name: "Read file" }).click();
  await page.getByRole("button", { name: "Looks right" }).click();
  await page.getByRole("button", { name: "Import 6 transactions" }).click();
  await expect(page.getByText("EXAMPLE WORKS PAYROLL").first()).toBeVisible();

  // Home: the paycheck, found in the bank, with nothing to set up.
  await fullHome(page);
  const card = page.getByRole("link", { name: "Paycheck, open it" });
  await expect(card).toContainText("$2,140.00");
  await expect(card).toContainText("found in your bank");
  await expect(card).toContainText("paid every 2 weeks");
  await card.click();
  await expect(page.getByRole("heading", { level: 1, name: "Paycheck" })).toBeVisible();

  // A file that isn't a stub is refused, and typing stays open.
  const start = page.getByRole("group", { name: "Where the rest went" });
  await start.getByLabel(/Add your pay stub/).setInputFiles({
    name: "stub.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("this is not a pdf at all"),
  });
  await expect(start.getByRole("alert")).toContainText("Couldn't open this file.");

  // A real stub PDF, read on the device: the form fills itself to check.
  await start.getByLabel(/Add your pay stub/).setInputFiles({
    name: "stub.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from(stubPdf(STUB_A)),
  });
  await expect(page.getByRole("status")).toContainText("Read from your stub.");
  await expect(page.getByLabel(/^Dental/)).toHaveValue("24.00");
  const home = page.getByRole("group", { name: "Take-home" });
  await expect(home).toContainText("$2,140.00");
  await expect(home).toContainText("✓ Matches your");

  // Negative: a line that isn't money is named and refused.
  await page.getByLabel(/^Medical/).fill("ninety");
  await page.getByRole("button", { name: "Save my paycheck" }).click();
  await expect(page.getByRole("alert")).toContainText("Check the amount for Medical.");
  await expect(page.getByLabel(/^Medical/)).toBeFocused();
  await page.getByLabel(/^Medical/).fill("96.00");
  await page.getByRole("button", { name: "Save my paycheck" }).click();

  const where = page.getByRole("group", { name: "Where it went" });
  await expect(where).toContainText("71% reached you");
  await expect(where).toContainText("$3,000 earned → $2,140 in your bank.");

  // A newer stub starts from the last: only Medical changes.
  await where.getByRole("button", { name: "Add a newer stub" }).click();
  await expect(page.getByLabel(/^Medical/)).toHaveValue("96.00");
  await page.getByLabel(/^Medical/).fill("142.00");
  await expect(page.getByRole("group", { name: "Take-home" })).toContainText("$2,094.00");
  // Destructive: earned emptied is caught before saving.
  await page.getByLabel("Earned, before anything comes out").fill("");
  await page.getByRole("button", { name: "Save my paycheck" }).click();
  await expect(page.getByRole("alert")).toContainText("Add what you earned.");
  await page.getByLabel("Earned, before anything comes out").fill("3000");
  await page.getByRole("button", { name: "Save my paycheck" }).click();
  const moved = page.getByRole("group", { name: "What changed" });
  await expect(moved).toContainText("Medical up $46");
  await expect(moved).toContainText("That's $1,196 a year.");

  // Data: still there after a reload (kept on this device).
  await page.reload();
  await expect(page.getByRole("group", { name: "What changed" })).toContainText("Medical up $46");
  await expect(page.getByRole("group", { name: /so far$/ })).toBeVisible();

  // Privacy: no request ever carried a paycheck figure or a stub line.
  for (const body of sent)
    for (const secret of ["2140", "2,140", "214000", "Federal Income Tax", "Medical", "300000"])
      expect(body, body.slice(0, 120)).not.toContain(secret);
});
