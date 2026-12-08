import { expect, test } from "@playwright/test";
import { isoInDays, readyAccount } from "./helpers.ts";

/**
 * December 7, 2026 (owner: "extensive destructive testing, negative testing and e2e tests"):
 * Monarch's November features end to end in Chrome on our own API. A made-up statement with
 * two plans from one merchant, a warehouse store charged twice and a coffee shop; two bills found from one
 * merchant and one dismissed; a bill on its own cadence (a bad number refused); a split rule
 * set from a charge and applied to the earlier one; a saved view that survives a reload; a
 * category's months with the usual; Hide amounts and its search action; and no amount, merchant
 * or split rule in any request.
 */
function statement() {
  const rows = [
    ...[110, 80, 50, 20].map((d) => `${isoInDays(-d)},STREAMCO,-9.99`),
    ...[95, 65, 35, 5].map((d) => `${isoInDays(-d)},STREAMCO,-2.99`),
    // today, so this month's Transactions shows it whatever day the suite runs
    ...[0, 31].map((d) => `${isoInDays(-d)},COSTCO WHSE,-100.00`),
    ...[0, 30, 60].map((d) => `${isoInDays(-d)},STARBUCKS STORE,-9.00`),
  ];
  const csv = ["Posting Date,Description,Amount", ...rows, ""].join("\n");
  return { name: "december.csv", mimeType: "text/csv", buffer: Buffer.from(csv) };
}

test("@phone Monarch's November: plans, cadence, split rules, views, usual, hide amounts", async ({
  page,
}) => {
  const sent: string[] = [];
  page.on("request", (r) => {
    const body = r.postData();
    if (body) sent.push(`${r.url()} ${body}`);
  });

  await readyAccount(page, "monarch");
  await page.goto("/import");
  await page.getByLabel(/Choose a statement file/).setInputFiles(statement());
  await page.getByRole("button", { name: "+ New account" }).click();
  await page.getByLabel("Account name").fill("Everyday card");
  await page.getByRole("button", { name: "Add account" }).click();
  await page.getByRole("button", { name: "Read file" }).click();
  await page.getByRole("button", { name: "Looks right" }).click();
  await page.getByRole("button", { name: "Import 13 transactions" }).click();
  await expect(page.getByText("STREAMCO").first()).toBeVisible();

  // Two plans from one merchant, found as two bills; saying no to one keeps the other.
  await page.goto("/bills");
  const plans = page.getByRole("region", { name: "Suggestion: Streamco" });
  await expect(plans).toHaveCount(2);
  await expect(plans.nth(0)).toContainText("$2.99");
  await expect(plans.nth(1)).toContainText("$9.99");
  await plans.nth(0).getByRole("button", { name: "Not a bill" }).click();
  await expect(plans).toHaveCount(1);
  await expect(plans).toContainText("$9.99");

  // A bill on its own cadence; a number outside the limits is named and refused.
  await page.getByRole("button", { name: "+ Add a bill" }).click();
  const sheet = page.getByRole("dialog", { name: "Add a bill or income" });
  await sheet.getByLabel("Name").fill("Groomer");
  await sheet.getByLabel("Amount").fill("65.00");
  await sheet.getByText("Your own", { exact: true }).click();
  await sheet.getByLabel("Next date").fill(isoInDays(12));
  await sheet.getByRole("textbox", { name: "Every" }).fill("60");
  await sheet.getByRole("button", { name: "Add" }).click();
  await expect(sheet.getByRole("alert")).toContainText("Every: 1 to 52 weeks.");
  await sheet.getByRole("textbox", { name: "Every" }).fill("7");
  await sheet.getByRole("button", { name: "Add" }).click();
  await expect(page.getByText(/Every 7 weeks/).first()).toBeVisible();
  // and it reaches the next 30 days
  await page.goto("/forecast");
  await expect(page.getByText("Groomer").first()).toBeVisible();

  // Always split: set from the latest Big Box charge, then the earlier one.
  await page.goto("/money?view=transactions");
  await page
    .getByRole("region", { name: "Transactions" })
    .getByText(/COSTCO/i)
    .first()
    .click();
  await page.getByRole("link", { name: "Always split like this" }).click();
  const rule = page.getByRole("region", { name: "Split rule" });
  await rule.getByLabel("Part 1 category").selectOption({ label: "Dining" });
  await rule.getByLabel("Part 1 amount").fill("20.00");
  await rule.getByLabel("Part 2 category").selectOption({ label: "Groceries" });
  await rule.getByLabel("Part 2 percent").fill("60");
  await rule.getByRole("button", { name: "Save rule" }).click();
  await expect(rule.getByRole("alert")).toContainText("The percents must add up to 100.");
  await rule.getByRole("button", { name: "Add a part" }).click();
  await rule.getByLabel("Part 3 category").selectOption({ label: "Shopping" });
  await rule.getByLabel("Part 3 percent").fill("40");
  await expect(rule.getByRole("status")).toContainText(
    "This $100.00: Dining $20.00 · Groceries $48.00 · Shopping $32.00",
  );
  await rule.getByRole("button", { name: "Save rule" }).click();
  const saved = page.getByRole("region", { name: "Split rule saved" });
  await expect(saved).toContainText("This one is split.");
  await saved.getByRole("button", { name: "Also split 1 earlier one" }).click();
  await expect(saved.getByRole("status")).toContainText("1 earlier one split.");
  await page.goto("/me/categories");
  await expect(page.getByRole("region", { name: "Split rules" })).toContainText(
    "$20.00 Dining · 60% Groceries · 40% Shopping",
  );

  // A saved view: filter, save, reload, reopen in one tap.
  await page.goto("/money?view=transactions");
  await page.getByLabel("Category").selectOption({ label: "Dining" });
  await page.getByRole("button", { name: "Save this view" }).click();
  await page.getByLabel("View name").fill("Eating out");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(
    page.getByRole("group", { name: "Saved views" }).getByRole("button", { name: "Eating out" }),
  ).toBeVisible();
  await page.reload();
  const views = page.getByRole("group", { name: "Saved views" });
  await views.getByRole("button", { name: "Eating out" }).click();
  const list = page.getByRole("region", { name: "Transactions" });
  await expect(list).toContainText(/STARBUCKS/i);
  // Costco's $20.00 Dining part (from the split rule) is here; its Groceries part is not
  await expect(list).toContainText("−$20.00");
  await expect(list).not.toContainText("Groceries");
  await expect(list).not.toContainText(/STREAMCO/i);

  // A category's months with the usual line.
  await page.goto("/money");
  await page
    .getByRole("region", { name: "By category" })
    .getByRole("link", { name: "Dining" })
    .click();
  const months = page.getByRole("group", { name: "By month" });
  await expect(months.getByRole("img")).toHaveAttribute("aria-label", /Usual \$|\.$/);

  // Hide amounts, then show them again from search.
  await page.goto("/me/look");
  // A switch drawn as a track: tap its label, as a person taps the track.
  const hide = page.getByRole("switch", { name: /Hide amounts/ });
  await hide.locator("xpath=ancestor::label").click();
  await expect(hide).toBeChecked();
  await page.goto("/money?view=transactions");
  await expect(page.getByText("$•••").first()).toBeVisible();
  await expect(page.getByRole("region", { name: "Transactions" })).not.toContainText("9.00");
  await page.keyboard.press("Control+k");
  const search = page.getByRole("dialog", { name: "Search" });
  await search.getByRole("combobox", { name: "Search Qash" }).fill("hide amounts");
  await search.getByRole("option", { name: /Hide or show amounts/ }).click();
  await expect(page.getByRole("region", { name: "Transactions" })).toContainText("9.00");

  // Budget's year so far: a plan this month, then the Year view and back to the month.
  // Pay, then with three months of history Budget suggests a plan: take it.
  await page.goto("/budget");
  await page
    .getByLabel(/paycheck/i)
    .first()
    .fill("2000");
  await page.getByRole("radio", { name: "Monthly" }).check();
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Use this budget" }).click();
  await page.getByText("Year", { exact: true }).click();
  const year = page.getByRole("group", { name: `${isoInDays(0).slice(0, 4)} so far` });
  await expect(year).toContainText("1 month with a plan");
  await year.locator("button[aria-label*='planned']").last().click();
  await year.getByRole("button", { name: /^Open / }).click();
  await expect(page.getByRole("radio", { name: "Month" })).toBeChecked();

  // Nothing about money, merchants or rules was sent.
  for (const word of ["STREAMCO", "COSTCO", "STARBUCKS", "Groomer", "Eating out", "4800", "48.00"])
    expect(
      sent.filter((s) => s.includes(word)),
      word,
    ).toEqual([]);
});

test("@phone in past markets: the Later plan through real years since 1928, history only", async ({
  page,
}) => {
  const sent: string[] = [];
  page.on("request", (r) => {
    const body = r.postData();
    if (body) sent.push(`${r.url()} ${body}`);
  });
  await readyAccount(page, "past");
  await page.goto("/insights/later");
  await page.getByLabel("Age now").fill("35");
  await page.getByLabel("Retire at", { exact: true }).fill("65");
  await page.getByLabel("Saved now").fill("20000");
  await page.getByLabel("Each month").fill("500");
  await page.getByLabel("Goal (optional)").fill("1000000");
  const card = page.getByRole("group", { name: "In past markets" });
  await expect(card).toContainText(/Reached your goal in \d+ of 69 runs\./);
  await expect(card).toContainText(/Lowest: a \d{4} start/);
  await expect(card).toContainText("In today's money. History, not a promise.");
  await expect(card).not.toContainText(/%|chance|probab/i);
  // The longest plan Later takes (16 to 100, 84 years) still has 15 real runs; with no goal
  // there is nothing to reach, so the word is plain and nothing is called short.
  await page.getByLabel("Age now").fill("16");
  await page.getByLabel("Retire at", { exact: true }).fill("100");
  await page.getByLabel("Goal (optional)").fill("");
  await expect(card).toContainText("Set a goal to compare 15 runs.");
  await expect(card.getByRole("img")).toHaveCount(0);
  // The plan stays on this device.
  for (const word of ["1000000", "100000000", "20000"])
    expect(
      sent.filter((s) => new RegExp(`[^0-9]${word}[^0-9]`).test(s)),
      word,
    ).toEqual([]);
});
