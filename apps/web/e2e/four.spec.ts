import { expect, test } from "@playwright/test";
import { isoInDays, readyAccount } from "./helpers.ts";

/**
 * Your four on Home's This month (owner, December 14, 2026): Fixed, Savings, Investing and
 * Guilt-free against the person's own ranges, which Adjust changes. With no pay set yet each part
 * shows its dollars, never a share of money in (shares of take-home are in home-four.test.tsx).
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
  await expect(card).toContainText("Fixed: $2,300.00.");
  await expect(card).toContainText("Investing: $600.00.");
  await expect(card).toContainText("Guilt-free: $800.00.");
  await expect(card).toContainText("Add your pay to see shares");
  await expect(card).not.toContainText("of money in");
  await card.scrollIntoViewIfNeeded();
  await page.screenshot({ path: test.info().outputPath("four-home.png"), fullPage: true });

  await page.getByRole("button", { name: "Adjust your four" }).click();
  const sheet = page.getByRole("dialog", { name: "Adjust your four" });
  await page.screenshot({ path: test.info().outputPath("four-adjust.png") });
  const fixed = sheet.getByRole("group", { name: "Fixed" });
  await fixed.getByRole("textbox", { name: "To %" }).fill("55");
  await sheet.getByRole("button", { name: "Save" }).click();
  await expect(sheet).toBeHidden();
  // No pay yet, so the range isn't drawn; it is kept, and the sheet opens with it.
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
});
