import { expect, test } from "@playwright/test";
import { newEmail, signUp } from "./helpers.ts";

test("@phone a new person signs up with an email code and a passkey, picks a trial, lands on Home", async ({
  page,
}) => {
  await signUp(page, newEmail("signup"));
  // No lasting Free plan: the trial comes first, 3 days on either plan, no card.
  await expect(page.getByRole("heading", { name: "Try Qash free" })).toBeVisible();
  await expect(page.getByText("Free for 3 days")).toHaveCount(2);
  await page.getByRole("radio", { name: /Private/ }).check();
  await page.getByRole("button", { name: "Start my 3-day free trial" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Make Qash yours" })).toBeVisible();
  // What brings you to Qash? (December 14, 2026): asked once, it opens those parts of Home.
  const why = page.getByRole("region", { name: "What brings you to Qash?" });
  await page.screenshot({ path: test.info().outputPath("why.png"), fullPage: true });
  await why.getByRole("button", { name: /Spend less/ }).click();
  await why.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByText(/You picked: Spend less\./)).toBeVisible();
  await page.getByRole("button", { name: "Done for now" }).click();
  await expect(page.getByRole("button", { name: "Spending", exact: true })).toHaveAttribute(
    "aria-expanded",
    "true",
  );
  await expect(page.getByText(/Yours first:/)).toBeVisible();
  await page.screenshot({ path: test.info().outputPath("home-why.png"), fullPage: true });
  await expect(page.getByText(/Private trial · \d days? left/)).toBeVisible();
});
