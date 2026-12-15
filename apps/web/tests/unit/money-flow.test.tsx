/**
 * Money flow (owner, December 5, 2026): what came in on the left, where it went on the right,
 * one word of value first and one thing to try. Expected values are worked out by hand below.
 */
import { screen, waitFor, within } from "@testing-library/react";
import { type Category, type Entry, openDb, seedDefaults } from "../../src/data/db.ts";
import { buildFlow, labelSpots, layoutFlow, trimTarget } from "../../src/features/flow/flow.ts";
import { buildLevels, layoutColumns } from "../../src/features/flow/levels.ts";
import { installFakeApi, readySession } from "../fakeApi.ts";
import { renderApp } from "../render.tsx";
import { viewOf } from "../viewOf.ts";

const TODAY = new Date("2026-10-28T12:00:00");

const cats = new Map<string, Category>(
  (
    [
      ["rent", "Rent", "need"],
      ["dining", "Dining", "want"],
      ["fun", "Fun", "want"],
      ["savings", "Savings", "save"],
    ] as const
  ).map(([id, name, bucket]) => [
    id,
    { id, name, kind: "expense", bucket, is_default: true, sort: 0 } as Category,
  ]),
);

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
    source: "manual",
    receipt_id: null,
    import_id: null,
    is_transfer: false,
    transfer_pair_id: null,
    split_parent_id: null,
    is_recurring: false,
    created_at: "2026-10-05T00:00:00Z",
    updated_at: "2026-10-05T00:00:00Z",
  } as Entry;
}

describe("buildFlow", () => {
  it("groups saving, keeps what's left over, and both sides add up", () => {
    // In 3,000; out rent 1,500 + dining 300 + fun 100 + savings 400 = 2,300; left over 700.
    const flow = buildFlow(
      {
        in_cents: 300000,
        out_cents: 230000,
        by_category: [
          { category_id: "rent", out_cents: 150000 },
          { category_id: "savings", out_cents: 40000 },
          { category_id: "dining", out_cents: 30000 },
          { category_id: "fun", out_cents: 10000 },
        ],
      },
      cats,
    );
    expect(flow?.uses.map((n) => [n.label, n.cents])).toEqual([
      ["Rent", 150000],
      ["Dining", 30000],
      ["Fun", 10000],
      ["Saved", 40000],
      ["Left over", 70000],
    ]);
    expect(flow?.sources.map((n) => n.cents)).toEqual([300000]);
    expect(flow?.total).toBe(300000);
    // The biggest want is the one to try spending less on, never rent.
    expect(flow && trimTarget(flow)?.label).toBe("Dining");
  });

  it("shows more out than in as its own source, and folds the sixth category into the rest", () => {
    // In 1,000; out 1,200 over six spending categories (the smallest, 50, joins Everything else).
    const ids = ["a", "b", "c", "d", "e", "f"];
    const many = new Map(cats);
    for (const id of ids)
      many.set(id, { id, name: id.toUpperCase(), kind: "expense", bucket: "want" } as Category);
    const flow = buildFlow(
      {
        in_cents: 100000,
        out_cents: 120000,
        by_category: [30000, 30000, 25000, 20000, 10000, 5000].map((c, i) => ({
          category_id: ids[i] ?? null,
          out_cents: c,
        })),
      },
      many,
    );
    expect(flow?.overCents).toBe(20000);
    expect(flow?.sources.map((n) => [n.label, n.cents])).toEqual([
      ["Came in", 100000],
      ["More than came in", 20000],
    ]);
    expect(flow?.uses.at(-1)).toMatchObject({ label: "Everything else", cents: 5000 });
    // Every band meets: the bands' widths at each end add up to the drawn height less the gaps.
    if (!flow) throw new Error("no flow");
    const { bands, right } = layoutFlow(flow, 240, 0);
    const width = (b: [number, number]) => b[1] - b[0];
    expect(bands.reduce((s, b) => s + width(b.from), 0)).toBeCloseTo(240);
    expect(bands.reduce((s, b) => s + width(b.to), 0)).toBeCloseTo(240);
    expect(right.at(-1)?.top).toBeCloseTo(240 - (5000 * 240) / 120000);
  });

  it("finds the biggest want even when it is folded into Everything else", () => {
    const many = new Map(cats);
    for (const id of ["n1", "n2", "n3", "n4", "n5"])
      many.set(id, { id, name: id, kind: "expense", bucket: "need" } as Category);
    const flow = buildFlow(
      {
        in_cents: 500000,
        out_cents: 260000,
        by_category: [
          ...["n1", "n2", "n3", "n4", "n5"].map((id) => ({ category_id: id, out_cents: 50000 })),
          { category_id: "dining", out_cents: 10000 },
        ],
      },
      many,
    );
    expect(flow?.uses.some((n) => n.label === "Dining")).toBe(false);
    expect(flow && trimTarget(flow)?.label).toBe("Dining");
  });

  it("spaces labels so none overlap, and keeps them inside the chart", () => {
    // Three nodes 4px apart need 30px each: pushed down to 15, 45, 75, which fits in 90.
    expect(labelSpots([10, 14, 18], 30, 90)).toEqual([15, 45, 75]);
    // 60, 90, 120 runs past 100 (the last may sit at 85): pulled up from the bottom only.
    expect(labelSpots([60, 64, 68], 30, 100)).toEqual([25, 55, 85]);
    // A tall first node keeps its label at its middle when only the bottom ones crowd.
    expect(labelSpots([50, 150, 154, 158], 30, 200)).toEqual([50, 125, 155, 185]);
  });

  it("has nothing to draw before money comes in", () => {
    expect(buildFlow({ in_cents: 0, out_cents: 500, by_category: [] }, cats)).toBeNull();
  });
});

describe("buildLevels", () => {
  it("groups In into needs, wants, saved and left over, then each category, every column adding up", () => {
    // In 3,000; rent 1,500 (need); dining 300 + fun 100 (wants); savings 400; left over 700.
    const levels = buildLevels(
      viewOf(
        {
          in_cents: 300000,
          out_cents: 230000,
          by_category: [
            { category_id: "rent", out_cents: 150000 },
            { category_id: "savings", out_cents: 40000 },
            { category_id: "dining", out_cents: 30000 },
            { category_id: "fun", out_cents: 10000 },
          ],
        },
        cats,
      ),
      cats,
    );
    if (!levels) throw new Error("no levels");
    expect(levels.columns[1].map((n) => [n.label, n.cents])).toEqual([
      ["Needs", 150000],
      ["Wants", 40000],
      ["Saved", 40000],
      ["Left over", 70000],
    ]);
    expect(levels.columns[2].map((n) => [n.label, n.cents])).toEqual([
      ["Rent", 150000],
      ["Dining", 30000],
      ["Fun", 10000],
    ]);
    const sum = (c: number) => (levels.columns[c] ?? []).reduce((s, n) => s + n.cents, 0);
    expect(sum(0)).toBe(300000);
    expect(sum(1)).toBe(300000);
    // Every bucket is fed exactly its amount, and each need and want bucket feeds its categories
    const into = (key: string) =>
      levels.links.filter((l) => l.to === key).reduce((s, l) => s + l.cents, 0);
    const outOf = (key: string) =>
      levels.links.filter((l) => l.from === key).reduce((s, l) => s + l.cents, 0);
    for (const b of levels.columns[1]) expect(into(b.key)).toBe(b.cents);
    expect(outOf("b:want")).toBe(40000);
    // Drawn, the bands leaving In stack to In's whole height, with no gap between them
    const { links } = layoutColumns(levels, 300, 0);
    const fromIn = links.filter((l) => l.link.from === "in").sort((a, b) => a.from[0] - b.from[0]);
    expect(fromIn[0]?.from[0]).toBeCloseTo(0);
    expect(fromIn.at(-1)?.from[1]).toBeCloseTo(300);
  });

  it("folds wants past the third into Other wants, and more out than in into an Over source", () => {
    const many = new Map(cats);
    for (const id of ["w1", "w2", "w3", "w4"])
      many.set(id, { id, name: id, kind: "expense", bucket: "want" } as Category);
    const levels = buildLevels(
      viewOf(
        {
          in_cents: 10000,
          out_cents: 14000,
          by_category: [4000, 4000, 3000, 3000].map((c, i) => ({
            category_id: `w${i + 1}`,
            out_cents: c,
          })),
        },
        many,
      ),
      many,
    );
    expect(levels?.columns[0].map((n) => [n.label, n.cents])).toEqual([
      ["In", 10000],
      ["Over", 4000],
    ]);
    expect(levels?.columns[2].at(-1)).toMatchObject({ label: "Other wants", cents: 3000 });
  });
});

describe("Money flow card", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(TODAY);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("says the share of each dollar the biggest category takes and offers a try on the biggest want", async () => {
    const db = openDb("u1");
    await seedDefaults(db);
    // In 3,000; rent 1,500 = 5000 bps → 50¢; dining 310 is the biggest want.
    await db.entries.bulkAdd([
      entry("pay", 300000, "in", "cat-paycheck"),
      entry("rent", 150000, "out", "cat-rent"),
      entry("dining", 31000, "out", "cat-dining"),
      entry("shop", 19000, "out", "cat-shopping"),
    ]);
    installFakeApi({ session: readySession() });
    renderApp("/money");
    const card = await screen.findByRole("region", { name: "Money flow" });
    await waitFor(() => expect(within(card).getByText("50¢")).toBeTruthy());
    expect(within(card).getByText("of each dollar goes to Rent / mortgage.")).toBeTruthy();
    const img = within(card).getByRole("img");
    expect(img.getAttribute("aria-label")).toContain("Left over $1,000.00");
    const tryIt = within(card).getByRole("link", { name: "Try spending less on Dining" });
    expect(tryIt.getAttribute("href")).toMatch(
      /^\/what-if\?lever=spend&category=cat-dining&amount=\d+$/,
    );
    expect(within(card).getByRole("link", { name: "See the entries" })).toBeTruthy();
    // The tiles: in 3,000; out 2,000; kept 1,000 = 3333 bps → 33% of pay
    expect(card).toHaveTextContent("$3,000.00In");
    expect(card).toHaveTextContent("$2,000.00Out");
    await waitFor(() => expect(card).toHaveTextContent("33%Kept of pay"));
  });
});
