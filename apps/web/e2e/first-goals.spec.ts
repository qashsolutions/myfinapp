import { expect, test } from "@playwright/test";
import { newEmail, signUp } from "./helpers.ts";

/**
 * What matters to you? (December 9, 2026): right after the trial, setup leads with the person's
 * own goals; two picks in their own order, one made, one not now, then Goals in that order.
 */
test("@phone a new person sets their own goals from setup", async ({ page }) => {
  await signUp(page, newEmail("first-goals"));
  const radio = page.getByRole("radio", { name: /Private/ });
  await radio.locator("xpath=ancestor::label").click();
  await page.getByRole("button", { name: "Start my 3-day free trial" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Make Qash yours" })).toBeVisible();
  const steps = page.getByRole("list", { name: "Things to set up" });
  await steps.getByRole("link").first().click();
  await expect(page.getByRole("heading", { level: 1, name: "What matters to you?" })).toBeVisible();

  const picks = page.getByRole("list", { name: "What matters to you" });
  await picks.getByRole("button", { name: /A habit to build/ }).click();
  await picks.getByRole("button", { name: /Save for something/ }).click();
  await page.screenshot({ path: test.info().outputPath("first-pick.png"), fullPage: true });
  await page.getByRole("button", { name: "Next" }).click();

  const save = page.getByRole("region", { name: /Save for something/ });
  await save.getByRole("button", { name: "Make it" }).click();
  await expect(save.getByText("Travel is on your goals.")).toBeVisible();
  await page.screenshot({ path: test.info().outputPath("first-shape.png"), fullPage: true });
  await page
    .getByRole("region", { name: /A habit to build/ })
    .getByRole("button", { name: "Not now" })
    .click();
  await page.getByRole("button", { name: "Next" }).click();
  await expect(page.getByRole("heading", { level: 2, name: "Your order" })).toBeVisible();
  await page.screenshot({ path: test.info().outputPath("first-order.png"), fullPage: true });
  await page.getByRole("button", { name: "Done" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Goals" })).toBeVisible();
  await expect(page.getByRole("list", { name: "Your goals" })).toContainText("Travel");
});
