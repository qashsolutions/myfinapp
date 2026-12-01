import { screen, waitFor } from "@testing-library/react";
import { type Entry, openDb, seedDefaults } from "../../src/data/db.ts";
import { byMerchantSize, lastPick } from "../../src/features/review/review.ts";
import { installFakeApi, readySession } from "../fakeApi.ts";
import { renderApp } from "../render.tsx";

/**
 * Sorting by merchant (owner, November 30, 2026): the biggest merchant first, what the person
 * picked before highlighted (never chosen for them), a hint under each category, and one line
 * on an entry saying why it has its category. Made-up rows only.
 */
function row(id: string, merchant: string, over: Partial<Entry> = {}): Entry {
  return {
    id,
    date: "2026-11-10",
    amount_cents: 2500,
    direction: "out",
    merchant,
    clean_description: merchant,
    raw_description: merchant,
    category_id: null,
    account_id: "acct-cash",
    source: "linked",
    receipt_id: null,
    import_id: null,
    is_transfer: false,
    transfer_pair_id: null,
    split_parent_id: null,
    is_recurring: false,
    created_at: "2026-11-10T00:00:00Z",
    updated_at: "2026-11-10T00:00:00Z",
    ...over,
  };
}

it("orders the queue by the merchant with the most rows, then newest first", () => {
  const rows = [
    row("a1", "EXAMPLE DELI", { date: "2026-11-12" }),
    row("b1", "EXAMPLE GROCER CO", { date: "2026-11-01" }),
    row("b2", "EXAMPLE GROCER CO", { date: "2026-11-09" }),
    row("b3", "EXAMPLE GROCER CO", { date: "2026-11-05" }),
  ];
  expect(byMerchantSize(rows).map((e) => e.id)).toEqual(["b2", "b3", "b1", "a1"]);
});

it("highlights the category picked before for the merchant, and shows each hint", async () => {
  const db = openDb("u1");
  await seedDefaults(db);
  await db.entries.bulkAdd([
    row("old", "EXAMPLE STALL", { date: "2026-10-01", category_id: "cat-groceries" }),
    row("new", "EXAMPLE STALL"),
  ]);
  expect(await lastPick(db, (await db.entries.get("new")) as Entry)).toBe("cat-groceries");
  installFakeApi({ session: readySession() });
  renderApp("/review");
  expect(
    await screen.findByRole("button", { name: "Groceries, picked before" }),
  ).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Dining" })).toHaveTextContent("eating out, takeaway");
  expect(
    screen.getByText("Words in a name sort most rows. Your picks here are kept."),
  ).toBeVisible();
});

it("says why an entry has its category: the word, the person's rule, or their pick", async () => {
  const db = openDb("u1");
  await seedDefaults(db);
  await db.entries.bulkAdd([
    row("word", "EXAMPLE BAZAAR", { category_id: "cat-groceries" }),
    row("rule", "EXAMPLE PLACE", { category_id: "cat-fun" }),
    row("mine", "EXAMPLE SHOP", { category_id: "cat-fun" }),
  ]);
  await db.merchant_rules.add({
    id: "r1",
    match: "EXAMPLE PLACE",
    category_id: "cat-fun",
    created_at: "2026-11-01T00:00:00Z",
  });
  installFakeApi({ session: readySession() });
  const view = renderApp("/entries/word");
  expect(await screen.findByText("Sorted by the word BAZAAR")).toBeInTheDocument();
  view.unmount();
  const again = renderApp("/entries/rule");
  expect(await screen.findByText("Your rule: EXAMPLE PLACE")).toBeInTheDocument();
  again.unmount();
  renderApp("/entries/mine");
  await waitFor(() => expect(screen.getByText("You picked it")).toBeInTheDocument());
});
