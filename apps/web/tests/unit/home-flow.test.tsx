import { screen, waitFor, within } from "@testing-library/react";
import { type Entry, openDb, seedDefaults } from "../../src/data/db.ts";
import { flowNodes } from "../../src/features/home/FlowCard.tsx";
import { installFakeApi, readySession } from "../fakeApi.ts";
import { renderApp } from "../render.tsx";

const TODAY = new Date("2026-10-19T12:00:00");
const sum = (ns: Array<{ cents: number }>) => ns.reduce((t, n) => t + n.cents, 0);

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

describe("Home's money flow (December 8, 2026)", () => {
  it("both sides add up: money in and refunds = categories + left over", () => {
    const { left, right } = flowNodes(
      {
        in_cents: 100000,
        net_cents: 30000,
        by_category: [
          { category_id: "a", out_cents: 50000 },
          { category_id: "b", out_cents: 25000 },
          { category_id: "c", out_cents: -5000 },
        ],
      },
      undefined,
    );
    expect(left.map((n) => [n.label, n.cents])).toEqual([
      ["Money in", 100000],
      ["Refunds", 5000],
    ]);
    expect(right.map((n) => n.label)).toEqual(["Not sorted yet", "Not sorted yet", "Left over"]);
    expect(sum(left)).toBe(sum(right));
  });

  it("when spending beats money in, the balance makes up the rest; six or more fold into Other", () => {
    const by = [9, 8, 7, 6, 5, 4, 3].map((k, i) => ({ category_id: `c${i}`, out_cents: k * 1000 }));
    const { left, right } = flowNodes(
      { in_cents: 30000, net_cents: -12000, by_category: by },
      undefined,
    );
    expect(left.at(-1)).toMatchObject({ label: "From your balance", cents: 12000, tone: "over" });
    expect(right).toHaveLength(6);
    expect(right.at(-1)).toMatchObject({ label: "Other", cents: 7000 });
    expect(sum(left)).toBe(sum(right));
  });

  it("draws on Home with the month's numbers and opens Money in & out", async () => {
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
      const card = await screen.findByRole("link", { name: "Money flow, open Money in & out" });
      expect(card).toHaveAttribute("href", "/money");
      expect(within(card).getByText("Covered")).toBeInTheDocument();
      // in $3,000; out $1,500 + $200; left over $1,300
      await waitFor(() =>
        expect(within(card).getByRole("img")).toHaveAccessibleName(
          "Money in $3,000.00. Went to Rent / mortgage $1,500.00, Groceries $200.00, Left over $1,300.00.",
        ),
      );
    } finally {
      vi.useRealTimers();
    }
  });
});
