import { expect, test } from "@playwright/test";
import { isoInDays, readyAccount } from "./helpers.ts";

/**
 * Your four on Home's This month (owner, December 14, 2026): Fixed, Savings, Investing and
 * Guilt-free against the person's own ranges, which Adjust changes. Shares are of the pay that
 * actually came in for the dates (owner, December 15, 2026), so imported pay is enough.
 * Pictures at phone and computer sizes.
 */
test("@phone Your four shows the month's split and takes the person's own ranges", async ({
  page,
}) => {
  await readyAccount(page, "four");
  const today = isoInDays(0);
  const csv = [
    "Posting Date,Description,Amount,Balance",
    `${today},ACME PAYROLL,"4,000.00",9000.00`,
    `${today},RENT OCTOBER,"-2,000.00",5000.00`,
    `${today},SAFEWAY #12,-200.00,7000.00`,
    `${today},COMCAST CABLE,-100.00,7200.00`,
    `${today},CHIPOTLE 88,-300.00,7300.00`,
    `${today},DOORDASH ORDER,-500.00,7600.00`,
    `${today},VANGUARD BUY,-600.00,8100.00`,
    "",
  ].join("\n");
  await page.goto("/import");
  await page
    .getByLabel(/Choose a statement file/)
    .setInputFiles({ name: "four.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
  await page.getByRole("button", { name: "+ New account" }).click();
  await page.getByLabel("Account name").fill("Everyday checking");
  await page.getByRole("button", { name: "Add account" }).click();
  await page.getByRole("button", { name: "Read file" }).click();
  await page.getByRole("button", { name: "Looks right" }).click();
  await page.getByRole("button", { name: "Import 7 transactions" }).click();
  await expect(page.getByText("ACME PAYROLL").first()).toBeVisible();

  await page.goto("/");
  const card = page.getByRole("region", { name: "This month" });
  // $4,000 of pay came in: Fixed 2,300 is 57.5%, inside 50–60%.
  await expect(card).toContainText("Fixed used 57.5% of your pay.");
  await expect(card).toContainText("Fixed: $2,300.00, 57.5% of pay. Your range 50–60%.");
  await expect(card).toContainText("Investing: $600.00, 15% of pay.");
  await expect(card).toContainText("Guilt-free: $800.00, 20% of pay.");
  await expect(card).toContainText("$300.00 left for fun");
  await card.scrollIntoViewIfNeeded();
  await page.screenshot({ path: test.info().outputPath("four-home.png"), fullPage: true });

  await page.getByRole("button", { name: "Adjust your four" }).click();
  const sheet = page.getByRole("dialog", { name: "Adjust your four" });
  await page.screenshot({ path: test.info().outputPath("four-adjust.png") });
  const fixed = sheet.getByRole("group", { name: "Fixed" });
  await fixed.getByRole("textbox", { name: "To %" }).fill("55");
  await sheet.getByRole("button", { name: "Save" }).click();
  await expect(sheet).toBeHidden();
  // The person's own range is drawn and kept, and the sheet opens with it.
  await expect(card).toContainText("Your range 50–55%.");
  await page.getByRole("button", { name: "Adjust your four" }).click();
  await expect(
    sheet.getByRole("group", { name: "Fixed" }).getByRole("textbox", { name: "To %" }),
  ).toHaveValue("55");
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();

  for (const width of [1440]) {
    await page.setViewportSize({ width, height: 1000 });
    await card.scrollIntoViewIfNeeded();
    await page.screenshot({ path: test.info().outputPath(`four-home-${width}.png`) });
  }

  // A tap on the answer opens Where it went for the same dates (December 15, 2026).
  await page.getByRole("link", { name: "Kept this month, see where it went" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Where it went" })).toBeVisible();
  const fixedRow = page.getByRole("button", { name: /^Fixed/ });
  await fixedRow.click();
  await expect(page.getByRole("button", { name: /^Rent/ })).toBeVisible();
  for (const [width, height] of [
    [390, 900],
    [1440, 1000],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.screenshot({ path: test.info().outputPath(`where-${width}.png`), fullPage: true });
  }
  // Pick the chart and what it's by (December 15, 2026, after Monarch's Reports).
  await page.locator("label", { hasText: /^Donut$/ }).click();
  await page.locator("label", { hasText: /^Category$/ }).click();
  await page.screenshot({ path: test.info().outputPath("where-donut.png"), fullPage: true });
  await page.locator("label", { hasText: "Bars" }).click();
  await page.locator("label", { hasText: /^Merchant$/ }).click();
  await expect(page.getByRole("button", { name: /^RENT OCTOBER/ })).toBeVisible();
  await page.screenshot({ path: test.info().outputPath("where-bars.png"), fullPage: true });
  await page.locator("label", { hasText: /^Flow$/ }).click();
  await page.setViewportSize({ width: 390, height: 900 });
  await page.screenshot({ path: test.info().outputPath("where-flow-phone.png"), fullPage: true });
  await page.getByRole("radio", { name: "the last 6 months" }).check();
  await expect(page.getByText(/out of .* in\./)).toBeVisible();
});
