import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { type Entry, openDb, seedDefaults } from "../../src/data/db.ts";
import { todayIso } from "../../src/lib/format.ts";
import { installFakeApi, readySession } from "../fakeApi.ts";
import { renderApp } from "../render.tsx";

function out(id: string, cents: number, category: string | null): Entry {
  const date = `${todayIso().slice(0, 7)}-01`;
  return {
    id,
    date,
    amount_cents: cents,
    direction: "out",
    merchant: id,
    clean_description: id.toUpperCase(),
    raw_description: null,
    category_id: category,
    account_id: "acct-cash",
    source: "manual",
    receipt_id: null,
    import_id: null,
    is_transfer: false,
    transfer_pair_id: null,
    split_parent_id: null,
    is_recurring: false,
    created_at: `${date}T00:00:00Z`,
    updated_at: `${date}T00:00:00Z`,
  };
}

/** Sorting comes up when it throws the numbers off (owner, December 2, 2026; invariant 132). */
describe("the sort nudge", () => {
  it("a third unsorted: Home's next move and Money in & out both say Sort", async () => {
    const user = userEvent.setup();
    const db = openDb("u1");
    await seedDefaults(db);
    // $100 sorted, $50 in three rows unsorted: 50 / 150 = 33%.
    await db.entries.bulkAdd([
      out("groc", 10000, "cat-groceries"),
      out("u1", 2000, null),
      out("u2", 2000, null),
      out("u3", 1000, null),
    ]);
    installFakeApi({ session: readySession() });
    renderApp("/");
    const title = await screen.findByRole("heading", { name: "Sort 3 rows" });
    const card = title.closest("section") as HTMLElement;
    expect(card).toHaveTextContent("33% of this month's spending has no category.");
    await user.click(within(card).getByRole("button", { name: "Sort them" }));
    expect(await screen.findByRole("heading", { name: "Sort your spending" })).toBeInTheDocument();
  });

  it("Money in & out leads with it, and it opens Sort your spending", async () => {
    const user = userEvent.setup();
    const db = openDb("u1");
    await seedDefaults(db);
    await db.entries.bulkAdd([out("groc", 10000, "cat-groceries"), out("u1", 5000, null)]);
    installFakeApi({ session: readySession() });
    renderApp("/money");
    const nudge = await screen.findByRole("region", { name: "Sort your spending" });
    expect(nudge).toHaveTextContent("33% of this month's spending has no category.");
    await user.click(within(nudge).getByRole("button", { name: "Sort 1" }));
    expect(await screen.findByRole("heading", { name: "Sort your spending" })).toBeInTheDocument();
  });

  it("under the 10% line it stays quiet", async () => {
    const db = openDb("u1");
    await seedDefaults(db);
    // $5 of $105: under 10%.
    await db.entries.bulkAdd([out("groc", 10000, "cat-groceries"), out("u1", 500, null)]);
    installFakeApi({ session: readySession() });
    renderApp("/money");
    await screen.findByRole("heading", { name: "Money in & out" });
    await screen.findByText(/1 to sort/);
    expect(screen.queryByRole("region", { name: "Sort your spending" })).toBeNull();
  });
});
