import { screen, waitFor } from "@testing-library/react";
import {
  type Account,
  type Category,
  type Entry,
  openDb,
  seedDefaults,
} from "../../src/data/db.ts";
import { DEFAULT_CATEGORIES } from "../../src/data/defaults.ts";
import { periodTotals } from "../../src/engine/bridge.ts";
import { createBudget } from "../../src/features/budget/useBudget.ts";
import { buildFlow } from "../../src/features/flow/flow.ts";
import { buildLevels } from "../../src/features/flow/levels.ts";
import { DEFAULT_TARGETS, shareText } from "../../src/features/four/four.ts";
import {
  buildPeriodView,
  type PeriodView,
  partOf,
  reconcile,
} from "../../src/features/four/periodView.ts";
import { applyCheck, checkRows } from "../../src/features/money/check.ts";
import { toRuleEntry } from "../../src/features/money/ruleEntries.ts";
import { monthOfPay, PERIOD_KEY, payPeriod } from "../../src/features/period/period.ts";
import { buildSlices, sliceFlow } from "../../src/features/where/slices.ts";
import { installFakeApi, readySession } from "../fakeApi.ts";
import { renderApp } from "../render.tsx";

/**
 * The one calculation (invariant 147, December 15, 2026): period → pay → four parts + Not sorted
 * → categories → entries, every parent the sum of its children to the cent. Made-up merchants
 * and amounts only.
 */
const categories = new Map<string, Category>(DEFAULT_CATEGORIES.map((c) => [c.id, c]));
const checking: Account = {
  id: "acct-chk",
  label: "Checking",
  type: "checking",
  last4: "1111",
  institution: null,
  currency: "USD",
  created_at: "2026-01-01T00:00:00Z",
};
const savings: Account = { ...checking, id: "acct-sav", label: "Savings", type: "savings" };
const card: Account = { ...checking, id: "acct-card", label: "Card", type: "credit_card" };
const accounts = new Map([checking, savings, card].map((a) => [a.id, a]));

function row(
  id: string,
  date: string,
  cents: number,
  direction: "in" | "out",
  category: string | null,
  extra: Partial<Entry> = {},
): Entry {
  return {
    id,
    date,
    amount_cents: cents,
    direction,
    merchant: id,
    clean_description: id.toUpperCase(),
    raw_description: null,
    category_id: category,
    account_id: "acct-chk",
    source: "import",
    receipt_id: null,
    import_id: null,
    is_transfer: false,
    transfer_pair_id: null,
    split_parent_id: null,
    is_recurring: false,
    created_at: `${date}T00:00:00Z`,
    updated_at: `${date}T00:00:00Z`,
    ...extra,
  };
}

/** The rule's own totals over the entries, then the view: as the app builds it. */
async function viewFor(start: string, end: string, entries: Entry[]): Promise<PeriodView> {
  const totals = await periodTotals(
    start,
    end,
    entries.filter((e) => !e.not_counted).map((e) => toRuleEntry(e, categories)),
  );
  return buildPeriodView({ totals, entries, categories, accounts });
}

const NOV28_PAY = row("pay", "2026-11-28", 400000, "in", "cat-paycheck", {
  count_on: "2026-12-01",
});

describe("every parent is the sum of its children (invariant 147)", () => {
  it("M9: Nov 28 pay moved to Dec 1 is Dec 1–15's pay, the shares' base", async () => {
    const view = await viewFor("2026-12-01", "2026-12-15", [
      NOV28_PAY,
      row("rent", "2026-12-03", 220000, "out", "cat-rent"),
    ]);
    expect(view.incomeCents).toBe(400000);
    expect(partOf(view, "fixed").cents).toBe(220000);
    expect(reconcile(view)).toEqual([]);
  });

  it("a card purchase and its payment from checking count once", async () => {
    const view = await viewFor("2026-12-01", "2026-12-31", [
      row("pay", "2026-12-01", 300000, "in", "cat-paycheck"),
      row("shoes", "2026-12-04", 9000, "out", "cat-shopping", { account_id: "acct-card" }),
      row("paycard", "2026-12-20", 9000, "out", null, { is_transfer: true }),
      row("cardin", "2026-12-20", 9000, "in", null, {
        account_id: "acct-card",
        is_transfer: true,
        card_in: "payment",
      }),
    ]);
    expect(view.outCents).toBe(9000);
    expect(view.unsortedInCents).toBe(0);
    expect(reconcile(view)).toEqual([]);
  });

  it("pending then posted: the posted row replaces it, never both", async () => {
    const pending = row("p1", "2026-12-05", 4500, "out", "cat-dining", { pending: true });
    const before = await viewFor("2026-12-01", "2026-12-31", [pending]);
    const posted = { ...pending, id: "p2", date: "2026-12-06", pending: false };
    const after = await viewFor("2026-12-01", "2026-12-31", [posted]);
    expect(before.outCents).toBe(after.outCents);
    expect(reconcile(before)).toEqual([]);
    expect(reconcile(after)).toEqual([]);
  });

  it("M1: a refund nets against its category, even past it", async () => {
    const view = await viewFor("2026-12-01", "2026-12-31", [
      row("pay", "2026-12-01", 100000, "in", "cat-paycheck"),
      row("tv", "2026-12-02", 50000, "out", "cat-shopping"),
      row("tvback", "2026-12-09", 60000, "in", "cat-shopping"),
      row("dinner", "2026-12-10", 8000, "out", "cat-dining"),
    ]);
    expect(view.parts.find((p) => p.id === "guilt")?.cents).toBe(-2000);
    expect(view.outCents).toBe(-2000);
    expect(view.refundCents).toBe(10000);
    expect(reconcile(view)).toEqual([]);
  });

  it("M1: a move into savings is its own line, never Savings or Out", async () => {
    const view = await viewFor("2026-12-01", "2026-12-31", [
      row("pay", "2026-12-01", 300000, "in", "cat-paycheck"),
      row("tosave", "2026-12-02", 50000, "out", null, { is_transfer: true }),
      row("saved", "2026-12-02", 50000, "in", null, { account_id: "acct-sav", is_transfer: true }),
      row("jar", "2026-12-03", 10000, "out", "cat-savings"),
    ]);
    expect(view.movedToSavingsCents).toBe(50000);
    expect(partOf(view, "savings").cents).toBe(10000);
    expect(view.outCents).toBe(10000);
    expect(reconcile(view)).toEqual([]);
  });

  it("M7: money in with no category that isn't pay is to sort, out of the base", async () => {
    const view = await viewFor("2026-12-01", "2026-12-31", [
      row("pay", "2026-12-01", 300000, "in", "cat-paycheck"),
      row("mystery", "2026-12-04", 2500, "in", null),
    ]);
    expect(view.inCents).toBe(302500);
    expect(view.incomeCents).toBe(300000);
    expect(view.unsortedInCents).toBe(2500);
    expect(reconcile(view)).toEqual([]);
  });

  it("passes on a realistic month and names what breaks on a broken view", async () => {
    const view = await viewFor("2026-12-01", "2026-12-31", [
      NOV28_PAY,
      row("pay2", "2026-12-12", 400000, "in", "cat-paycheck"),
      row("rent", "2026-12-01", 180000, "out", "cat-rent"),
      row("power", "2026-12-08", 9500, "out", "cat-utilities"),
      row("shop1", "2026-12-03", 12345, "out", "cat-groceries"),
      row("shop2", "2026-12-17", 6789, "out", "cat-groceries", { account_id: "acct-card" }),
      row("taco", "2026-12-06", 2350, "out", "cat-dining"),
      row("tacoback", "2026-12-07", 350, "in", "cat-dining"),
      row("loan", "2026-12-15", 25000, "out", "cat-debt-payoff"),
      row("broker", "2026-12-16", 60000, "out", "cat-investing"),
      row("stash", "2026-12-16", 40000, "out", "cat-savings"),
      row("odd", "2026-12-18", 1999, "out", null),
      row("skip", "2026-12-19", 5000, "out", "cat-fun", { not_counted: true }),
    ]);
    expect(reconcile(view)).toEqual([]);
    expect(partOf(view, "fixed").cents).toBe(180000 + 9500 + 12345 + 6789 + 25000);
    const broken: PeriodView = {
      ...view,
      parts: view.parts.map((p) => (p.id === "fixed" ? { ...p, cents: p.cents + 1 } : p)),
    };
    expect(reconcile(broken).map((m) => m.what)).toEqual([
      "Out = four parts + Not sorted",
      "fixed = its categories",
    ]);
  });

  it("a month of pay periods adds up to its periods", async () => {
    const entries = [
      row("pay1", "2026-12-04", 200000, "in", "cat-paycheck"),
      row("rent", "2026-12-05", 150000, "out", "cat-rent"),
      row("pay2", "2026-12-18", 200000, "in", "cat-paycheck"),
      row("food", "2026-12-30", 9000, "out", "cat-groceries"),
    ];
    const span = monthOfPay("2026-12-10", ["2026-12-04", "2026-12-18"], null, "biweekly");
    expect(span).toEqual({
      kind: "month",
      start: "2026-12-04",
      end: "2026-12-31",
      periods: [
        { start: "2026-12-04", end: "2026-12-17" },
        { start: "2026-12-18", end: "2026-12-31" },
      ],
    });
    const rules = entries.map((e) => toRuleEntry(e, categories));
    const totals = await periodTotals("2026-12-04", "2026-12-31", rules);
    const periods = await Promise.all(
      (span?.periods ?? []).map(async (p) => {
        const t = await periodTotals(p.start, p.end, rules);
        return { start: p.start, end: p.end, inCents: t.in_cents, outCents: t.out_cents };
      }),
    );
    const view = buildPeriodView({ totals, entries, categories, accounts, periods });
    expect(reconcile(view)).toEqual([]);
    expect(reconcile({ ...view, periods: periods.slice(0, 1) }).map((m) => m.what)).toEqual([
      "month In = its pay periods",
      "month Out = its pay periods",
    ]);
  });
});

describe("a month is its whole pay periods; a pay period never ends at today (M11)", () => {
  it("ends one pay interval after the last payday when the next isn't known", () => {
    expect(payPeriod("2026-12-05", ["2026-11-28"], null, "biweekly")).toEqual({
      kind: "pay",
      start: "2026-11-28",
      end: "2026-12-11",
    });
    expect(payPeriod("2026-12-05", ["2026-12-01"], null, "monthly")?.end).toBe("2026-12-31");
    expect(payPeriod("2026-12-20", ["2026-12-15"], null, "semimonthly")?.end).toBe("2026-12-29");
    expect(payPeriod("2026-12-05", ["2026-12-01"], null, "weekly")?.end).toBe("2026-12-07");
  });

  it("takes every period that starts in the month, whole, into the next month", () => {
    const span = monthOfPay("2026-10-19", ["2026-10-02", "2026-10-16"], null, "biweekly");
    expect(span?.start).toBe("2026-10-02");
    expect(span?.end).toBe("2026-11-12");
    expect(span?.periods).toHaveLength(3);
    expect(monthOfPay("2026-10-19", [], null, null)).toBeNull();
  });
});

describe("one part function for every screen (M2, M3, M4)", () => {
  const totals = {
    start: "2026-12-01",
    end: "2026-12-31",
    in_cents: 300000,
    out_cents: 230000,
    saved_cents: 40000,
    kept_cents: 110000,
    by_category: [
      { category_id: "cat-rent", out_cents: 150000 },
      { category_id: "cat-debt-payoff", out_cents: 20000 },
      { category_id: "cat-savings", out_cents: 40000 },
      { category_id: "cat-dining", out_cents: 30000 },
      { category_id: "cat-fun", out_cents: -10000 },
    ],
  };
  const view = buildPeriodView({ totals, entries: null, categories });

  it("M4: Debt payoff is Fixed in the money flow, never Saved", () => {
    const flow = buildFlow(totals, categories);
    expect(flow?.uses.find((n) => n.key === "saved")?.cents).toBe(40000);
    expect(flow?.uses.some((n) => n.categoryId === "cat-debt-payoff")).toBe(true);
  });

  it("M2: Where it went's four are Home's four", () => {
    const four = buildSlices("four", view, categories, []);
    expect(four.find((s) => s.key === "savings")?.cents).toBe(partOf(view, "savings").cents);
    expect(four.find((s) => s.key === "fixed")?.cents).toBe(partOf(view, "fixed").cents);
  });

  it("M3: Left over is the same on a phone (two columns) and a computer (three)", () => {
    const slices = buildSlices("category", view, categories, []);
    const phone = sliceFlow(slices, view);
    const levels = buildLevels(view, categories, "four");
    const left = levels?.columns[1].find((n) => n.key === "b:left")?.cents;
    expect(phone.leftCents).toBe(70000);
    expect(left).toBe(70000);
    const sum = (list: Array<{ cents: number }>) => list.reduce((s, n) => s + n.cents, 0);
    expect(sum(phone.sources)).toBe(sum(phone.uses));
  });
});

describe("colours and one decimal at the edges (owner, December 15, 2026)", () => {
  const T = DEFAULT_TARGETS;
  // The rule's own edges (tones and tenths) are golden cases: services/rules/tests/golden/
  // four.view/fixed_*, savings_*, guilt_left_* (G.29). Here: the view carries them to the words.
  it("49.9% green, 50% and 60% amber, 60.1% red, each read as it is", () => {
    const fixed = (cents: number) =>
      partOf(
        buildPeriodView({
          totals: {
            start: "2026-12-01",
            end: "2026-12-31",
            in_cents: 100000,
            out_cents: cents,
            saved_cents: 0,
            kept_cents: 100000 - cents,
            by_category: [{ category_id: "cat-rent", out_cents: cents }],
          },
          entries: null,
          categories,
        }),
        "fixed",
      );
    const edges = [49990, 50000, 60000, 60010, 55250].map(fixed);
    expect(edges.map((p) => p.tone)).toEqual(["good", "warn", "warn", "bad", "warn"]);
    expect(edges.map((p) => shareText(p.shareTenths ?? 0))).toEqual([
      "49.9%",
      "50%",
      "60%",
      "60.1%",
      "55.3%",
    ]);
    expect(T.savings).toEqual({ low: 1000, high: 1000 });
  });
});

describe("M7: money in that isn't pay is asked about", () => {
  it("asks Pay or a refund; Refund takes the store's category, Income counts as income", async () => {
    const db = openDb("u1");
    await seedDefaults(db);
    const shop = row("ACME STORE", "2026-12-02", 7000, "out", "cat-shopping");
    const back = row("ACME STORE", "2026-12-09", 7000, "in", null);
    back.id = "back";
    const gift = row("gift", "2026-12-10", 5000, "in", null);
    await db.entries.bulkAdd([shop, back, gift]);
    const rows = checkRows([back, gift], new Set(), new Map(), {});
    expect(rows.map((r) => [r.kind, r.choices])).toEqual([
      ["money_in", ["income", "refund_in"]],
      ["money_in", ["income", "refund_in"]],
    ]);
    const forBack = rows.find((r) => r.entry.id === "back");
    const forGift = rows.find((r) => r.entry.id === "gift");
    if (!forBack || !forGift) throw new Error("no rows");
    await applyCheck(db, forBack, "refund_in");
    await applyCheck(db, forGift, "income");
    expect((await db.entries.get("back"))?.category_id).toBe("cat-shopping");
    expect((await db.entries.get("gift"))?.category_id).toBe("cat-other-income");
  });
});

describe("Home's bars with moved pay (M9, M10)", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-10T12:00:00"));
  });
  afterEach(() => vi.useRealTimers());

  it.each([
    ["Your dates", { kind: "own", start: "2026-12-01", end: "2026-12-15" }, "2026-12-15"],
    // No Budget take-home: the calendar month's bars were grey before (M9).
    ["This month", { kind: "month" }, "2026-12-31"],
  ])(
    "%s with Nov 28 pay moved in: coloured shares, never grey; the check is stored",
    async (name, choice, end) => {
      const db = openDb("u1");
      await seedDefaults(db);
      await db.accounts.add(checking);
      await db.settings.put({ key: PERIOD_KEY, value: choice, updated_at: "2026-12-01T00:00:00Z" });
      await db.entries.bulkAdd([NOV28_PAY, row("rent", "2026-12-03", 220000, "out", "cat-rent")]);
      installFakeApi({ session: readySession() });
      renderApp("/");
      const card = await screen.findByRole("region", { name });
      await waitFor(() =>
        expect(card).toHaveTextContent("Fixed: $2,200.00, 55% of pay. Your range 50–60%."),
      );
      expect(card.querySelector(".four__fill--warn")).not.toBeNull();
      await waitFor(async () => {
        const stored = await db.computed_results.get("reconcile:2026-12-10");
        expect(stored?.payload).toEqual({ spans: { [`2026-12-01~${end}`]: [] } });
      });
    },
  );
});

describe("Budget keeps its plan's own reading, on the same totals (M12)", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-10T12:00:00"));
  });
  afterEach(() => vi.useRealTimers());

  it("Budget's spent so far is the period total's Out over the same days", async () => {
    const db = openDb("u1");
    await createBudget(db, "2026-12", "50_30_20", 400000, []);
    await seedDefaults(db);
    const entries = [
      row("pay", "2026-12-01", 400000, "in", "cat-paycheck"),
      row("loan", "2026-12-05", 30000, "out", "cat-debt-payoff"),
      row("rent", "2026-12-02", 150000, "out", "cat-rent"),
      row("tv", "2026-12-03", 20000, "out", "cat-shopping"),
      row("tvback", "2026-12-08", 5000, "in", "cat-shopping"),
      row("odd", "2026-12-09", 1500, "out", null),
      row("move", "2026-12-09", 9000, "out", null, { is_transfer: true }),
    ];
    await db.entries.bulkAdd(entries);
    const view = await viewFor("2026-12-01", "2026-12-10", entries);
    expect(reconcile(view)).toEqual([]);
    installFakeApi({ session: readySession() });
    renderApp("/budget");
    await waitFor(async () => {
      const s = (await db.computed_results.get("budget_summary:2026-12-01"))?.payload as
        | { total_spent_cents: number; buckets: Array<{ bucket: string; spent_cents: number }> }
        | undefined;
      expect(s?.total_spent_cents).toBe(view.outCents);
      // Its 50/30/20 names Debt payoff "Save + pay down", as the method does; your four, Fixed.
      expect(s?.buckets.find((b) => b.bucket === "save")?.spent_cents).toBe(30000);
    });
  });
});
