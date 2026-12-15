import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Entry } from "../../src/data/db.ts";
import { openDb, seedDefaults } from "../../src/data/db.ts";
import { DEFAULT_CATEGORIES } from "../../src/data/defaults.ts";
import { buildSlices, sliceFlow } from "../../src/features/where/slices.ts";
import { installFakeApi, readySession } from "../fakeApi.ts";
import { renderApp } from "../render.tsx";
import { viewOf } from "../viewOf.ts";

const TODAY = new Date("2026-12-15T12:00:00");

function row(
  id: string,
  cents: number,
  direction: "in" | "out",
  merchant: string,
  category: string | null,
): Entry {
  return {
    id,
    date: "2026-12-05",
    amount_cents: cents,
    direction,
    merchant,
    clean_description: merchant.toUpperCase(),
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
    created_at: "2026-12-05T00:00:00Z",
    updated_at: "2026-12-05T00:00:00Z",
  };
}

const ENTRIES = [
  row("pay", 400000, "in", "Acme", "cat-paycheck"),
  row("rent", 200000, "out", "Landlord", "cat-rent"),
  row("tj1", 6000, "out", "Trader Joe's", "cat-groceries"),
  row("tj2", 4000, "out", "Trader Joe's", "cat-groceries"),
  row("din", 30000, "out", "Chipotle", "cat-dining"),
];

describe("Where it went: one set of slices for every chart (December 15, 2026)", () => {
  const categories = new Map(DEFAULT_CATEGORIES.map((c) => [c.id, c]));
  const view = viewOf(
    {
      in_cents: 400000,
      by_category: [
        { category_id: "cat-rent", out_cents: 200000 },
        { category_id: "cat-groceries", out_cents: 10000 },
        { category_id: "cat-dining", out_cents: 30000 },
      ],
    },
    categories,
  );

  it("slices by your four, by category and by merchant all add up to the same money out", () => {
    const sum = (by: "four" | "category" | "merchant") =>
      buildSlices(by, view, categories, ENTRIES).reduce((s, x) => s + x.cents, 0);
    expect(sum("four")).toBe(240000);
    expect(sum("category")).toBe(240000);
    expect(sum("merchant")).toBe(240000);
    const merchants = buildSlices("merchant", view, categories, ENTRIES);
    expect(merchants.map((m) => [m.label, m.cents])).toEqual([
      ["Landlord", 200000],
      ["Chipotle", 30000],
      ["Trader Joe's", 10000],
    ]);
    // The flow's two sides meet: In and Over on the left, the slices and Left over on the right.
    const flow = sliceFlow(merchants, view);
    const left = flow.sources.reduce((s, n) => s + n.cents, 0);
    const right = flow.uses.reduce((s, n) => s + n.cents, 0);
    expect(left).toBe(right);
  });

  it("switches chart and grouping, and a merchant opens its entries", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(TODAY);
    try {
      const db = openDb("u1");
      await seedDefaults(db);
      await db.entries.bulkAdd(ENTRIES);
      installFakeApi({ session: readySession() });
      const user = userEvent.setup();
      renderApp("/where");
      const list = await screen.findByRole("list", { name: "What it went to" });
      expect(within(list).getByRole("button", { name: /^Fixed/ })).toBeInTheDocument();
      await user.click(screen.getByRole("radio", { name: "Donut" }));
      expect(await screen.findByRole("img", { name: /\$2,400\.00 out/ })).toBeInTheDocument();
      await user.click(screen.getByRole("radio", { name: "Bars" }));
      await user.click(screen.getByRole("radio", { name: "Category" }));
      await user.click(screen.getByRole("radio", { name: "Donut" }));
      await user.click(screen.getByRole("radio", { name: "Merchant" }));
      await waitFor(() =>
        expect(within(list).getByRole("button", { name: /^Trader Joe's/ })).toBeInTheDocument(),
      );
      expect(localStorage.getItem("stackd.where.chart")).toBe("donut");
      expect(localStorage.getItem("stackd.where.by")).toBe("merchant");
      await user.click(within(list).getByRole("button", { name: /^Trader Joe's/ }));
      expect(
        await screen.findByRole("heading", { level: 1, name: "Trader Joe's" }),
      ).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });
});
