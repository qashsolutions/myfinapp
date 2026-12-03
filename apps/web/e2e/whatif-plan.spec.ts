import { expect, type Page, test } from "@playwright/test";
import { readyAccount } from "./helpers.ts";

async function addDebt(page: Page, name: string, balance: string, apr: string, minimum: string) {
  await page.getByRole("button", { name: "+ Add", exact: true }).click();
  const sheet = page.getByRole("dialog", { name: "Add a card or loan" });
  await sheet.getByLabel("Name").fill(name);
  await sheet.getByLabel("Balance").fill(balance);
  await sheet.getByLabel("APR %").fill(apr);
  await sheet.getByLabel("Minimum payment").fill(minimum);
  await sheet.getByRole("button", { name: "Add" }).click();
  await expect(sheet).toBeHidden();
}

test("@phone build your own: drag a change into the plan, see it together, and it is kept", async ({
  page,
}, info) => {
  await readyAccount(page, "plan");
  await page.goto("/bills?tab=debt");
  // $300 at 12% with $100 a month: 4 months and $6.14 interest (bills.payoff_plan).
  await addDebt(page, "Card", "300", "12", "100");
  await page.goto("/what-if");
  await page.getByRole("link", { name: "Build your own · several changes at once" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Build your own" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Your numbers" })).toContainText(
    "1 debt · $300.00 owed.",
  );

  // Dragged with the pointer from Changes into Your plan.
  const plan = page.getByRole("list", { name: "Changes in your plan" });
  await page
    .getByRole("button", { name: /More on debts/ })
    .dragTo(page.getByText("Drag a change here, or tap one below."));
  await expect(plan.getByRole("listitem")).toHaveCount(1);
  // Worked by hand: $200 a month pays it in 2 months with $4.03 interest.
  const result = page.getByRole("region", { name: "With your changes" });
  await expect(result).toContainText("Debt-free 2 months sooner · $2.11 less interest");
  await page.screenshot({ path: info.outputPath("build-your-own.png"), fullPage: true });

  // Kept for next time.
  await page.reload();
  await expect(
    page.getByRole("list", { name: "Changes in your plan" }).getByRole("listitem"),
  ).toHaveCount(1);
});
