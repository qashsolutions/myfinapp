import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { readyAccount } from "./helpers.ts";

/**
 * Switch to Qash end to end (December 8, 2026): a made-up Monarch export read on the device, its
 * columns checked, two new accounts, a category matched, then what came over and the entries in
 * Money in & out. Tagged @phone, so it runs at phone size and on a computer. No row of the file
 * ever reaches the server.
 */

const FIXTURES = join(import.meta.dirname, "..", "tests", "fixtures", "switch");

test("@phone switch to Qash: a Monarch export comes over, read on this device", async ({
  page,
}) => {
  const sent: string[] = [];
  page.on("request", (r) => {
    if (r.url().includes("/api/")) sent.push(`${r.url()} ${r.postData() ?? ""}`);
  });
  await readyAccount(page, "switch");

  // From the import screen's link.
  await page.goto("/import");
  await page.getByRole("link", { name: "Coming from another app?" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Switch to Qash" })).toBeVisible();
  await page.getByRole("radio", { name: "Monarch" }).check();
  await expect(page.getByText("Read on this device. Nothing is sent.")).toBeVisible();
  await page.getByLabel(/Choose the export file/).setInputFiles({
    name: "monarch-transactions.csv",
    mimeType: "text/csv",
    buffer: readFileSync(join(FIXTURES, "monarch-transactions.csv")),
  });
  await expect(page.getByText("12 rows")).toBeVisible();
  await page.getByRole("button", { name: "Read file" }).click();

  await expect(page.getByRole("heading", { name: "We found these columns" })).toBeVisible();
  await expect(page.getByLabel("Bank text")).toHaveValue(/\d+/);
  const preview = page.getByRole("list", { name: "The first rows as they'll be saved" });
  await expect(preview.getByText("Acme Payroll")).toBeVisible();
  await page.screenshot({ path: test.info().outputPath("switch-columns.png"), fullPage: true });
  await page.getByRole("button", { name: "Looks right" }).click();

  await expect(page.getByRole("heading", { name: "Which accounts?" })).toBeVisible();
  await page.getByRole("button", { name: "Next: categories" }).click();

  await expect(page.getByRole("heading", { name: "Sort the categories" })).toBeVisible();
  await page.screenshot({ path: test.info().outputPath("switch-categories.png"), fullPage: true });
  await page
    .locator(".switch-card", { hasText: "Coffee Shops" })
    .getByRole("combobox")
    .selectOption({ label: "Dining" });
  await page.getByRole("button", { name: "Bring in 12 entries" }).click();

  await expect(page.getByRole("heading", { name: "Here's what came over" })).toBeVisible();
  await expect(page.getByText("12 entries added. The file wasn't kept.")).toBeVisible();
  const card = page.locator(".switch-card", { hasText: "Cashback Card" });
  await expect(card.getByText("6 added")).toBeVisible();
  await expect(card.getByText("1 marked as a transfer")).toBeVisible();
  await page.screenshot({ path: test.info().outputPath("switch-report.png"), fullPage: true });
  // Nothing on the page is wider than the screen.
  const wide = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  expect(wide).toBe(false);

  await page.getByRole("link", { name: "Open Money in & out" }).click();
  await expect(page.getByText("October 2026")).toBeVisible();
  await expect(page.getByText("Pine Hardware").first()).toBeVisible();

  // The rows stayed on the device.
  for (const r of sent) {
    expect(r).not.toContain("Pine Hardware");
    expect(r).not.toContain("MAPLE GROCER");
    expect(r).not.toContain("family, weekly");
    expect(r).not.toContain("Cashback Card");
  }
});
