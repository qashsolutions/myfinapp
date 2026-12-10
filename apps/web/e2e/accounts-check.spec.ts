import { expect, test } from "@playwright/test";
import { readyAccount } from "./helpers.ts";

/**
 * "Anything missing?" (December 9, 2026): a new account is asked once per kind; "I don't have
 * one" is remembered after a reload, and a typed balance turns its row Added ✓. Nothing typed
 * here is sent.
 */
test("@phone Anything missing? asks once and remembers the answer", async ({ page }) => {
  await readyAccount(page, "acheck");
  const sent: string[] = [];
  page.on("request", (r) => sent.push(`${r.url()} ${r.postData() ?? ""}`));
  await page.goto("/accounts-check");
  await expect(page.getByRole("heading", { level: 1, name: "Anything missing?" })).toBeVisible();
  const summary = page.getByRole("region", { name: "Your accounts" });
  await expect(summary).toContainText("Missing");
  await expect(summary).toContainText("8 to look at");
  await page.screenshot({ path: test.info().outputPath("accounts-check.png"), fullPage: true });

  const list = page.getByRole("list", { name: "Every kind" });
  const row = (name: string) => list.getByRole("listitem").filter({ hasText: name });
  await row("Retirement").getByRole("button", { name: "I don't have one" }).click();
  await expect(row("Retirement")).toContainText("You said you don't have one.");
  await expect(summary).toContainText("7 to look at");

  await row("Investments").getByRole("button", { name: "Add it" }).click();
  await page.getByRole("button", { name: "Type its balance" }).click();
  const sheet = page.getByRole("dialog", { name: "Something you own" });
  await sheet.getByRole("textbox", { name: "Name" }).fill("Made-up brokerage");
  await sheet.getByRole("textbox", { name: "What it's worth" }).fill("4321.00");
  await sheet.getByRole("button", { name: "Save" }).click();
  await expect(row("Investments")).toContainText("Added ✓");

  await page.reload();
  await expect(row("Retirement")).toContainText("You said you don't have one.");
  await expect(row("Investments")).toContainText("Added ✓");
  await expect(summary).toContainText("6 to look at");
  await page.screenshot({
    path: test.info().outputPath("accounts-check-answered.png"),
    fullPage: true,
  });
  expect(sent.join("\n")).not.toMatch(/432100|4321|Made-up brokerage/);
});
