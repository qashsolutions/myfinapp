import { screen, waitFor, within } from "@testing-library/react";
import { type Entry, openDb, seedDefaults } from "../../src/data/db.ts";
import { installFakeApi, readySession } from "../fakeApi.ts";
import { renderApp } from "../render.tsx";

const TODAY = new Date("2026-10-19T12:00:00");

function entry(id: string, cents: number, direction: "in" | "out", category: string): Entry {
  return {
    id,
    date: "2026-10-05",
    amount_cents: cents,
    direction,
    merchant: id,
    clean_description: id.toUpperCase(),
    raw_description: null,
    category_id: category,
    account_id: "acct-cash",
    source: "import",
    receipt_id: null,
    import_id: null,
    is_transfer: false,
    transfer_pair_id: null,
    split_parent_id: null,
    is_recurring: false,
    created_at: "2026-10-05T00:00:00Z",
    updated_at: "2026-10-05T00:00:00Z",
  };
}

/**
 * Home's Money flow is Money in & out's own card, never a second drawing of it (December 8,
 * 2026: a Home-only copy reused the shared card's class names and restyled its chart).
 */
describe("Home's money flow (December 8, 2026)", () => {
  it("shows the same Money flow card as Money in & out, once", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(TODAY);
    try {
      const db = openDb("u1");
      await seedDefaults(db);
      await db.entries.bulkAdd([
        entry("pay", 300000, "in", "cat-paycheck"),
        entry("rent", 150000, "out", "cat-rent"),
        entry("food", 20000, "out", "cat-groceries"),
      ]);
      installFakeApi({ session: readySession() });
      renderApp("/");
      const card = await screen.findByRole("region", { name: "Money flow" });
      // in $3,000, out $1,700: kept $1,300 = 43% of pay
      await waitFor(() => expect(card).toHaveTextContent("43%Kept of pay"));
      expect(within(card).getByRole("link", { name: "See the entries" })).toBeInTheDocument();
      expect(screen.getAllByText("Money flow")).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });
});
