import { expect, type Page, test } from "@playwright/test";
import { newEmail, openHomeParent, signUp } from "./helpers.ts";

/**
 * What matters to you, on Home (December 9, 2026): right after the trial, Make Qash yours opens
 * Home's card; three priorities picked, put in the person's own order by drag, then a jar made
 * for one, a jar the person has linked to another, and no jar for now on the third. A reload
 * keeps it all.
 */
function card(page: Page) {
  return page.getByRole("region", { name: "What matters to you" });
}
function labels(page: Page) {
  return card(page).locator(".prio__label");
}

test("@phone a new person sets their priorities on Home and makes jars from them", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await signUp(page, newEmail("priorities"));
  const radio = page.getByRole("radio", { name: /Private/ });
  await radio.locator("xpath=ancestor::label").click();
  await page.getByRole("button", { name: "Start my 3-day free trial" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Make Qash yours" })).toBeVisible();
  const steps = page.getByRole("list", { name: "Things to set up" });
  await steps.getByRole("link", { name: /What matters to you/ }).click();
  await expect(card(page)).toBeVisible();

  // Pick three, in the person's own tap order.
  const picks = card(page).getByRole("list", { name: "What matters to you" });
  await picks.getByRole("button", { name: /Save for something/ }).click();
  await picks.getByRole("button", { name: /Pay off a card or loan/ }).click();
  await picks.getByRole("button", { name: /Retire someday/ }).click();
  await page.screenshot({ path: test.info().outputPath("prio-menu.png"), fullPage: true });
  await card(page).getByRole("button", { name: "Save", exact: true }).click();
  await expect(labels(page)).toHaveText([
    "Save for something",
    "Pay off a card or loan",
    "Retire someday",
  ]);

  // Drag Retire someday to the top by its handle.
  const handle = card(page).getByRole("button", { name: "Drag Retire someday" });
  const top = card(page).getByRole("listitem", { name: "Save for something" });
  const from = await handle.boundingBox();
  const to = await top.boundingBox();
  if (!from || !to) throw new Error("no boxes");
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2, to.y + 4, { steps: 8 });
  await page.mouse.up();
  await expect(labels(page)).toHaveText([
    "Retire someday",
    "Save for something",
    "Pay off a card or loan",
  ]);

  // Make a jar (suggested) for Save for something.
  await card(page)
    .getByRole("listitem", { name: "Save for something" })
    .getByRole("button", { name: "Make a jar (suggested)" })
    .click();
  const sheet = page.getByRole("dialog", { name: "A jar for Save for something" });
  await sheet.getByRole("button", { name: "Make it" }).click();
  await expect(sheet).toBeHidden();
  await expect(card(page).getByRole("list", { name: "Jars for Save for something" })).toContainText(
    "Travel",
  );

  // A jar of the person's own, from the builder; then Use a jar I have on the card.
  await page.goto("/goals/new");
  await page.getByRole("button", { name: "Change what it's for" }).click();
  const what = page.getByRole("dialog", { name: "What's it for?" });
  await what.getByLabel("Or name your own").fill("Kayak");
  await what.getByRole("button", { name: "Use this" }).click();
  await page.getByRole("button", { name: "Create jar" }).click();
  await expect(page).toHaveURL(/\/goals\/[0-9a-f-]{36}$/);
  // Back on Home the card is short again (December 10, 2026); one tap opens it.
  await page.goto("/");
  await openHomeParent(page, "Goals");
  await page.getByRole("button", { name: "Show more of What matters to you" }).click();
  await expect(card(page).getByRole("list", { name: "Not linked yet" })).toContainText("Kayak");
  await card(page)
    .getByRole("listitem", { name: "Pay off a card or loan" })
    .getByRole("button", { name: "Use a jar I have" })
    .click();
  await page
    .getByRole("dialog", { name: "Use a jar for Pay off a card or loan" })
    .getByRole("button", { name: /Kayak/ })
    .click();
  await expect(
    card(page).getByRole("list", { name: "Jars for Pay off a card or loan" }),
  ).toContainText("Kayak");

  // No jar for now on Retire someday.
  await card(page)
    .getByRole("listitem", { name: "Retire someday" })
    .getByRole("button", { name: "No jar for now" })
    .click();
  await expect(card(page).getByRole("listitem", { name: "Retire someday" })).toContainText(
    "No jar",
  );
  await page.screenshot({ path: test.info().outputPath("prio-list.png"), fullPage: true });

  await page.reload();
  await expect(labels(page)).toHaveText([
    "Retire someday",
    "Save for something",
    "Pay off a card or loan",
  ]);
  await expect(card(page).getByRole("list", { name: "Jars for Save for something" })).toContainText(
    "Travel",
  );
  await expect(
    card(page).getByRole("list", { name: "Jars for Pay off a card or loan" }),
  ).toContainText("Kayak");
  await expect(card(page).getByRole("listitem", { name: "Retire someday" })).toContainText(
    "No jar",
  );
  await expect(card(page).getByRole("list", { name: "Not linked yet" })).toHaveCount(0);
  // How it sits on a laptop and a desktop (owner: every screen fits its device).
  for (const width of [1440, 1920]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(card(page)).toBeVisible();
    await page.screenshot({ path: test.info().outputPath(`prio-home-${width}.png`) });
  }
});
