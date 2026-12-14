import { expect, test } from "@playwright/test";
import { newEmail, openHomeParent, signUp } from "./helpers.ts";

/**
 * Short cards on Home (owner, December 10, 2026): Your money and This month full and visual,
 * the rest short; one tap opens a card in place, a hover shows what it's for, Show less folds
 * it, and Customize Home makes a card full. Since December 14, 2026 Home shows the answer first
 * and the rest under parents: Ahead opens Next 30 days. Pictures at phone, laptop and desktop.
 */
test("@phone Home's short cards open with one tap and can be made full", async ({ page }) => {
  test.setTimeout(120_000);
  await signUp(page, newEmail("short"));
  const radio = page.getByRole("radio", { name: /Private/ });
  await radio.locator("xpath=ancestor::label").click();
  await page.getByRole("button", { name: "Start my 3-day free trial" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Make Qash yours" })).toBeVisible();
  await page.goto("/");

  // One focus: only the answer until a parent opens.
  const open = page.getByRole("button", { name: "Show more of Next 30 days" });
  await expect(page.getByRole("region", { name: "This month" })).toBeVisible();
  await expect(open).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath("focus-home.png"), fullPage: true });
  await openHomeParent(page, "Ahead");
  await expect(open).toBeVisible();
  await expect(page.getByRole("button", { name: "Show more of This month" })).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath("short-home.png"), fullPage: true });

  // A tap on the short card opens it in place; its own link is not followed.
  await open.click();
  await expect(page).toHaveURL(/\/$/);
  const less = page.getByRole("button", { name: "Show less of Next 30 days" });
  await expect(less).toBeVisible();
  await page.screenshot({ path: test.info().outputPath("short-open.png"), fullPage: true });
  await less.click();
  await expect(open).toBeVisible();

  // Customize Home: make it full.
  await page.getByRole("button", { name: "Customize Home" }).click();
  const sheet = page.getByRole("dialog", { name: "Customize Home" });
  await page.screenshot({ path: test.info().outputPath("short-customize.png") });
  await sheet.getByRole("button", { name: "Short Next 30 days" }).click();
  await expect(sheet.getByRole("button", { name: "Short Next 30 days" })).toHaveText("Full");
  await sheet.getByRole("button", { name: "Done" }).click();
  await expect(open).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("heading", { name: "Next 30 days" })).toBeVisible();
  await expect(open).toHaveCount(0);

  for (const width of [1440, 1920]) {
    await page.setViewportSize({ width, height: 1000 });
    const tipCard = page.getByRole("button", { name: /^Show more of / }).first();
    await tipCard.hover();
    await expect(tipCard.getByRole("tooltip")).toBeVisible();
    await page.screenshot({ path: test.info().outputPath(`short-home-${width}.png`) });
  }
});
