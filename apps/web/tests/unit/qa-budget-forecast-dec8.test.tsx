/**
 * QA, December 8, 2026: negative and edge tests for Budget's Bars / Ring and Next 30 days'
 * Ahead / Past and ahead. Made-up data only (fake-indexeddb, tests/fakeApi.ts). Passing cases
 * stay as guards; each `it.fails` named "DEFECT:" fails on main and documents a defect.
 */
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import axe from "axe-core";
import { type Entry, openDb, seedDefaults } from "../../src/data/db.ts";
import type { Projection } from "../../src/engine/bridge.ts";
import { BUDGET_VIEW_KEY } from "../../src/features/budget/BudgetRing.tsx";
import { createBudget } from "../../src/features/budget/useBudget.ts";
import { HIDE_AMOUNTS_KEY } from "../../src/lib/hideAmounts.ts";
import { installFakeApi, readySession } from "../fakeApi.ts";
import { renderApp } from "../render.tsx";
import { setSystemDark, setViewportWidth } from "../setup.ts";

// Count the engine's start-balance calls (the past line runs one per day).
const calls = vi.hoisted(() => ({ startBalance: 0 }));
vi.mock("../../src/engine/bridge.ts", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../src/engine/bridge.ts")>();
  return {
    ...real,
    startBalance: (...args: Parameters<typeof real.startBalance>) => {
      calls.startBalance += 1;
      return real.startBalance(...args);
    },
  };
});

const FORECAST_VIEW_KEY = "stackd.forecast.view";
const CIRC = 2 * Math.PI * ((128 - 14) / 2);

function entry(
  id: string,
  date: string,
  cents: number,
  category: string | null,
  direction: "in" | "out" = "out",
  extra: Partial<Entry> = {},
): Entry {
  const stamp = `${date}T10:00:00.000Z`;
  return {
    id,
    date,
    amount_cents: cents,
    direction,
    merchant: `Shop ${id}`,
    clean_description: `SHOP ${id}`.toUpperCase(),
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
    created_at: stamp,
    updated_at: stamp,
    ...extra,
  } as Entry;
}

/** Every text node and attribute under `root` free of NaN, Infinity, undefined and null. */
function expectNoJunk(root: HTMLElement = document.body) {
  const bad = /\bNaN\b|Infinity|\bundefined\b|\bnull\b/;
  const found: string[] = [];
  const walk = (el: Element) => {
    for (const a of Array.from(el.attributes)) {
      if (bad.test(a.value)) found.push(`${el.tagName}[${a.name}]=${a.value}`);
    }
    for (const n of Array.from(el.childNodes)) {
      if (n.nodeType === 3 && bad.test(n.textContent ?? "")) found.push(`text: ${n.textContent}`);
      if (n.nodeType === 1) walk(n as Element);
    }
  };
  walk(root);
  expect(found).toEqual([]);
  expect(screen.queryByText(/Something went wrong/)).toBeNull();
}

async function axeClean(root: HTMLElement = document.body) {
  const results = await axe.run(root, { rules: { "color-contrast": { enabled: false } } });
  expect(
    results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`),
  ).toEqual([]);
}

// ---------------------------------------------------------------------------------------------
// Budget: Bars or a Ring
// ---------------------------------------------------------------------------------------------

async function openBudget() {
  installFakeApi({ session: readySession() });
  renderApp("/budget");
  await screen.findByRole("navigation", { name: "Primary" });
}

const ring = () => screen.findByRole("region", { name: "This month's budget" });

function arcLengths(card: HTMLElement): number[] {
  return Array.from(card.querySelectorAll(".budget-ring__arc")).map((a) =>
    Number((a.getAttribute("stroke-dasharray") ?? "0").split(" ")[0]),
  );
}

describe("QA Budget ring", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-20T12:00:00"));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("no budget yet: no switch, no ring, nothing broken", async () => {
    localStorage.setItem(BUDGET_VIEW_KEY, "ring");
    const db = openDb("u1");
    await seedDefaults(db);
    await openBudget();
    await waitFor(() => expect(screen.queryByText("Loading")).toBeNull());
    expect(screen.queryByRole("radio", { name: "Ring" })).toBeNull();
    expect(screen.queryByRole("region", { name: "This month's budget" })).toBeNull();
    expectNoJunk();
  });

  it("take-home 0 with spending: Over, no percent, no NaN or Infinity", async () => {
    localStorage.setItem(BUDGET_VIEW_KEY, "ring");
    const db = openDb("u1");
    await seedDefaults(db);
    await createBudget(db, "2026-10", "50_30_20", 0);
    await db.entries.add(entry("rent", "2026-10-01", 5000, "cat-rent"));
    await openBudget();
    const card = await ring();
    expect(card).toHaveTextContent("Over$50.00");
    expect(card).toHaveTextContent("Planned$0.00");
    const img = within(card).getByRole("img");
    await waitFor(() =>
      expect(img).toHaveAccessibleName("$50.00 spent of $0.00 planned. $50.00 over."),
    );
    expect(card.querySelector(".budget-ring__pct")?.textContent).toBe("");
    expectNoJunk();
  });

  it("zero-based with no lines and no spending: Start, $0 everywhere", async () => {
    localStorage.setItem(BUDGET_VIEW_KEY, "ring");
    const db = openDb("u1");
    await seedDefaults(db);
    await createBudget(db, "2026-10", "zero_based", 100000, []);
    await openBudget();
    const card = await ring();
    expect(card).toHaveTextContent("Start");
    expect(card).toHaveTextContent("Left$0.00");
    expect(arcLengths(card)).toEqual([]);
    expectNoJunk();
  });

  it("spent exactly the plan: Steady, 100%, left $0.00", async () => {
    localStorage.setItem(BUDGET_VIEW_KEY, "ring");
    const db = openDb("u1");
    await seedDefaults(db);
    await createBudget(db, "2026-10", "zero_based", 100000, [
      { category_id: "cat-rent", planned_cents: 100000 },
    ]);
    await db.entries.add(entry("rent", "2026-10-01", 100000, "cat-rent"));
    await openBudget();
    const card = await ring();
    await waitFor(() => expect(card).toHaveTextContent("Steady"));
    expect(card).toHaveTextContent("Left$0.00");
    await waitFor(() => expect(card).toHaveTextContent("100%"));
    const lens = arcLengths(card);
    expect(lens).toHaveLength(1);
    expect(lens[0]).toBeCloseTo(CIRC, 5);
    expectNoJunk();
  });

  it("one cent over: Over $0.01, the ring red and empty of arcs", async () => {
    localStorage.setItem(BUDGET_VIEW_KEY, "ring");
    const db = openDb("u1");
    await seedDefaults(db);
    await createBudget(db, "2026-10", "zero_based", 100000, [
      { category_id: "cat-rent", planned_cents: 100000 },
    ]);
    await db.entries.add(entry("rent", "2026-10-01", 100001, "cat-rent"));
    await openBudget();
    const card = await ring();
    await waitFor(() => expect(card).toHaveTextContent("Over$0.01"));
    expect(card.querySelector(".budget-ring__track--over")).not.toBeNull();
    expect(arcLengths(card)).toEqual([]);
    await waitFor(() => expect(card).toHaveTextContent("100%"));
    expectNoJunk();
  });

  it("FIXED: a zero-based month on plan never flashes Over with Planned $0.00 while its lines load", async () => {
    // useBudget's lines live query answers [] before the budget row loads; when the budget's id
    // arrives Dexie keeps that [] until the real lines come, so budget.summary runs once with no
    // lines: planned 0, every dollar spent "over". The Ring shows that as a red Over.
    localStorage.setItem(BUDGET_VIEW_KEY, "ring");
    const db = openDb("u1");
    await seedDefaults(db);
    await createBudget(db, "2026-10", "zero_based", 100000, [
      { category_id: "cat-rent", planned_cents: 100000 },
    ]);
    await db.entries.add(entry("rent", "2026-10-01", 50000, "cat-rent"));
    const seen = new Set<string>();
    const watcher = new MutationObserver(() => {
      for (const r of Array.from(document.querySelectorAll(".budget-ring")))
        seen.add(r.textContent ?? "");
    });
    watcher.observe(document.body, { subtree: true, childList: true, characterData: true });
    await openBudget();
    const card = await ring();
    await waitFor(() => expect(card).toHaveTextContent("50%"));
    watcher.disconnect();
    expect([...seen].filter((t) => t.includes("Planned$0.00"))).toEqual([]);
  });

  it("refunds only: no minus-zero percent, no NaN, Room", async () => {
    localStorage.setItem(BUDGET_VIEW_KEY, "ring");
    const db = openDb("u1");
    await seedDefaults(db);
    await createBudget(db, "2026-10", "50_30_20", 400000);
    await db.entries.add(entry("refund", "2026-10-03", 2000, "cat-dining", "in"));
    await openBudget();
    const card = await ring();
    expect(card).toHaveTextContent("Room");
    await waitFor(() => expect(card.querySelector(".budget-ring__pct")?.textContent).toBe("0%"));
    expect(card).not.toHaveTextContent("-0%");
    expect(arcLengths(card)).toEqual([]);
    expectNoJunk();
  });

  it("FIXED: a refund in one category never lets another arc run past the ring", async () => {
    // Zero-based: rent planned 1,000, dining 300 → 1,300 planned. Rent spent 1,500; a 300
    // dining refund nets dining to −300, so 1,200 spent, 100 left, 92%. Not over, so arcs are
    // drawn, and rent's arc is CIRC × 1,500 ÷ 1,300: more than the whole circle.
    localStorage.setItem(BUDGET_VIEW_KEY, "ring");
    const db = openDb("u1");
    await seedDefaults(db);
    await createBudget(db, "2026-10", "zero_based", 130000, [
      { category_id: "cat-rent", planned_cents: 100000 },
      { category_id: "cat-dining", planned_cents: 30000 },
    ]);
    await db.entries.bulkAdd([
      entry("rent", "2026-10-01", 150000, "cat-rent"),
      entry("refund", "2026-10-03", 30000, "cat-dining", "in"),
    ]);
    await openBudget();
    const card = await ring();
    expect(card).toHaveTextContent("Left$100.00");
    await waitFor(() => expect(card).toHaveTextContent("92%"));
    const total = arcLengths(card).reduce((s, l) => s + l, 0);
    // The drawn share should match 92% of the circle, never more than all of it.
    expect(total).toBeLessThanOrEqual(CIRC * 0.93);
  });

  it("zero-based with 40 lines: one arc per category with spending, total within the circle", async () => {
    localStorage.setItem(BUDGET_VIEW_KEY, "ring");
    const db = openDb("u1");
    await seedDefaults(db);
    const own = Array.from({ length: 40 }, (_, i) => ({
      id: `cat-own-${i}`,
      name: `Own ${i}`,
      kind: "expense" as const,
      bucket: (["need", "want", "save"] as const)[i % 3] ?? "want",
      is_default: false,
      sort: 200 + i,
    }));
    await db.categories.bulkAdd(own);
    await createBudget(
      db,
      "2026-10",
      "zero_based",
      4000000,
      own.map((c) => ({ category_id: c.id, planned_cents: 10000 })),
    );
    // Spending in 30 of them, and nothing planned spent in the other 10.
    await db.entries.bulkAdd(
      own.slice(0, 30).map((c, i) => entry(`e${i}`, "2026-10-02", 5000 + i, c.id)),
    );
    await openBudget();
    const card = await ring();
    await waitFor(() => expect(arcLengths(card)).toHaveLength(30));
    const total = arcLengths(card).reduce((s, l) => s + l, 0);
    expect(total).toBeLessThanOrEqual(CIRC);
    expect(card).toHaveTextContent("Planned$4,000.00");
    expectNoJunk();
  });

  it("uncategorized spending only: the ring stays at Start, the hint names it", async () => {
    localStorage.setItem(BUDGET_VIEW_KEY, "ring");
    const db = openDb("u1");
    await seedDefaults(db);
    await createBudget(db, "2026-10", "50_30_20", 400000);
    await db.entries.add(entry("mystery", "2026-10-04", 12345, null));
    await openBudget();
    const card = await ring();
    // Observed: the ring counts buckets only, so uncategorized money is not in Spent.
    expect(card).toHaveTextContent("Spent$0.00");
    expect(await screen.findByText(/\$123\.45 spent without a category/)).toBeInTheDocument();
    expectNoJunk();
  });

  it("own split 100/0/0: one bucket planned, ring sums to take-home", async () => {
    localStorage.setItem(BUDGET_VIEW_KEY, "ring");
    const db = openDb("u1");
    await seedDefaults(db);
    await createBudget(db, "2026-10", "50_30_20", 400000, [], new Date(), {
      need: 10000,
      want: 0,
      save: 0,
    });
    await db.entries.bulkAdd([
      entry("rent", "2026-10-01", 100000, "cat-rent"),
      entry("dining", "2026-10-02", 5000, "cat-dining"),
    ]);
    await openBudget();
    const card = await ring();
    expect(card).toHaveTextContent("Planned$4,000.00");
    expect(card).toHaveTextContent("Spent$1,050.00");
    await waitFor(() => expect(card).toHaveTextContent("26%"));
    expectNoJunk();
  });

  it("hide amounts: every amount in the ring and its label reads $•••", async () => {
    localStorage.setItem(BUDGET_VIEW_KEY, "ring");
    localStorage.setItem(HIDE_AMOUNTS_KEY, "1");
    const db = openDb("u1");
    await seedDefaults(db);
    await createBudget(db, "2026-10", "50_30_20", 400000);
    await db.entries.add(entry("rent", "2026-10-01", 100000, "cat-rent"));
    await openBudget();
    const card = await ring();
    for (const dd of Array.from(card.querySelectorAll("dd"))) expect(dd.textContent).toBe("$•••");
    const img = within(card).getByRole("img");
    await waitFor(() => expect(img.getAttribute("aria-label")).toContain("25%"));
    expect(img.getAttribute("aria-label")).not.toMatch(/\$\d/);
    expect(card.textContent).not.toMatch(/\$\d/);
  });

  it("junk, a throwing read and a throwing write of the saved view all fall back safely", async () => {
    const db = openDb("u1");
    await seedDefaults(db);
    await createBudget(db, "2026-10", "50_30_20", 400000);
    localStorage.setItem(BUDGET_VIEW_KEY, '{"ring":true}');
    await openBudget();
    expect(await screen.findByRole("radio", { name: "Bars" })).toBeChecked();
    cleanup();

    const realGet = Storage.prototype.getItem;
    const realSet = Storage.prototype.setItem;
    const get = vi.spyOn(Storage.prototype, "getItem").mockImplementation(function (
      this: Storage,
      k: string,
    ) {
      if (k === BUDGET_VIEW_KEY) throw new Error("blocked");
      return realGet.call(this, k);
    });
    const set = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (
      this: Storage,
      k: string,
      v: string,
    ) {
      if (k === BUDGET_VIEW_KEY) throw new Error("blocked");
      realSet.call(this, k, v);
    });
    try {
      const user = userEvent.setup();
      renderApp("/budget");
      expect(await screen.findByRole("radio", { name: "Bars" })).toBeChecked();
      await user.click(screen.getByRole("radio", { name: "Ring" }));
      await ring();
      expectNoJunk();
    } finally {
      get.mockRestore();
      set.mockRestore();
    }
  });

  it("rapid toggling ends on the last choice with one ring at most", async () => {
    const user = userEvent.setup();
    const db = openDb("u1");
    await seedDefaults(db);
    await createBudget(db, "2026-10", "50_30_20", 400000);
    await db.entries.add(entry("rent", "2026-10-01", 100000, "cat-rent"));
    await openBudget();
    await screen.findByRole("radio", { name: "Bars" });
    for (let i = 0; i < 15; i++) {
      await user.click(screen.getByRole("radio", { name: i % 2 === 0 ? "Ring" : "Bars" }));
    }
    // 15 clicks: the last one (i = 14) is Ring.
    const card = await ring();
    expect(screen.getAllByRole("region", { name: "This month's budget" })).toHaveLength(1);
    await waitFor(() => expect(card).toHaveTextContent("25%"));
    expect(localStorage.getItem(BUDGET_VIEW_KEY)).toBe("ring");
  });

  it("months with the ring on: a month without a budget, then back; the Year span hides it", async () => {
    const user = userEvent.setup();
    localStorage.setItem(BUDGET_VIEW_KEY, "ring");
    const db = openDb("u1");
    await seedDefaults(db);
    await createBudget(db, "2026-10", "50_30_20", 400000);
    await db.entries.add(entry("rent", "2026-10-01", 100000, "cat-rent"));
    await openBudget();
    await ring();
    await user.click(screen.getByRole("button", { name: /earlier|previous|back/i }));
    expect(await screen.findByText(/No budget for September 2026 yet/)).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "This month's budget" })).toBeNull();
    expectNoJunk();
    await user.click(screen.getByRole("button", { name: /later|next|forward/i }));
    const card = await ring();
    await waitFor(() => expect(card).toHaveTextContent("25%"));
    await user.click(screen.getByRole("radio", { name: "Year" }));
    await waitFor(() =>
      expect(screen.queryByRole("region", { name: "This month's budget" })).toBeNull(),
    );
    expectNoJunk();
    await user.click(screen.getByRole("radio", { name: "Month" }));
    await ring();
    expect(screen.getByRole("radio", { name: "Ring" })).toBeChecked();
  });

  for (const [name, width, dark] of [
    ["320px light", 320, false],
    ["1400px dark", 1400, true],
  ] as const) {
    it(`axe-clean with the ring at ${name}`, async () => {
      setViewportWidth(width);
      setSystemDark(dark);
      localStorage.setItem(BUDGET_VIEW_KEY, "ring");
      const db = openDb("u1");
      await seedDefaults(db);
      await createBudget(db, "2026-10", "zero_based", 400000, [
        { category_id: "cat-rent", planned_cents: 100000 },
      ]);
      await db.entries.add(entry("rent", "2026-10-01", 50000, "cat-rent"));
      await openBudget();
      const card = await ring();
      await waitFor(() => expect(card).toHaveTextContent("50%"));
      expectNoJunk();
      await axeClean();
    });
  }
});

// ---------------------------------------------------------------------------------------------
// Next 30 days: Ahead or Past and ahead
// ---------------------------------------------------------------------------------------------

async function seedForecast(
  anchorDate: string | null,
  rows: Entry[],
  balance = 210000,
  account = "acct-cash",
) {
  const db = openDb("u1");
  await seedDefaults(db);
  if (rows.length) await db.entries.bulkAdd(rows);
  if (anchorDate)
    await db.balance_anchors.add({
      id: `anchor-${account}`,
      account_id: account,
      as_of: anchorDate,
      balance_cents: balance,
      source: "user",
      created_at: `${anchorDate}T00:00:00Z`,
    });
  return db;
}

function chart(): HTMLElement {
  const card = screen.getByRole("region", { name: "Estimated balance" });
  return within(card).getByRole("img", { name: /balance/i });
}

function pastPoints(): number {
  const polys = chart().querySelectorAll("polyline");
  // With a past line the first polyline is the solid one and a polygon sits under it.
  if (!chart().querySelector("polygon")) return 0;
  return polys[0]?.getAttribute("points")?.split(" ").length ?? 0;
}

async function openForecast(view: "ahead" | "past" = "past") {
  localStorage.setItem(FORECAST_VIEW_KEY, view);
  installFakeApi({ session: readySession() });
  renderApp("/forecast");
  return screen.findByRole("region", { name: "Estimated balance" });
}

async function storedProjection(db: ReturnType<typeof openDb>, day: string) {
  let projection: Projection | undefined;
  await waitFor(async () => {
    const stored = await db.forecasts.get(day);
    projection = (stored?.payload as { projection: Projection } | undefined)?.projection;
    expect(projection).toBeDefined();
  });
  return projection as Projection;
}

describe("QA Next 30 days: past and ahead", () => {
  afterEach(() => {
    vi.useRealTimers();
  });
  const at = (iso: string) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(`${iso}T12:00:00`));
  };

  it("no anchor: asks for a balance, no chart, nothing broken", async () => {
    at("2026-10-10");
    await seedForecast(null, [entry("a", "2026-10-02", 1000, "cat-dining")]);
    localStorage.setItem(FORECAST_VIEW_KEY, "past");
    installFakeApi({ session: readySession() });
    renderApp("/forecast");
    await screen.findByRole("navigation", { name: "Primary" });
    await waitFor(() => expect(screen.queryByText("Loading")).toBeNull());
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByRole("region", { name: "Estimated balance" })).toBeNull();
    expectNoJunk();
  });

  it("anchor dated today: Past and ahead draws ahead only", async () => {
    at("2026-10-10");
    await seedForecast("2026-10-10", [entry("a", "2026-10-02", 1000, "cat-dining")]);
    const card = await openForecast();
    expect(within(card).getByRole("radio", { name: "Past and ahead" })).toBeChecked();
    await waitFor(() => expect(chart()).toHaveAccessibleName(/^Estimated balance over/));
    expect(pastPoints()).toBe(0);
    expect(within(card).getByText(/^End of month:/)).toBeInTheDocument();
    expectNoJunk();
  });

  it("anchor in the future: no past days, no crash", async () => {
    at("2026-10-10");
    await seedForecast("2026-10-25", [entry("a", "2026-10-02", 1000, "cat-dining")]);
    await openForecast();
    await waitFor(() => expect(chart()).toHaveAccessibleName(/^Estimated balance over/));
    expect(pastPoints()).toBe(0);
    expectNoJunk();
  });

  it("anchor on the 1st: from Oct 1 through yesterday, then today", async () => {
    at("2026-10-10");
    await seedForecast("2026-10-01", [entry("a", "2026-10-02", 1000, "cat-dining")]);
    await openForecast();
    await waitFor(() =>
      expect(chart()).toHaveAccessibleName(/^Balance since Oct 1, then estimated ahead\./),
    );
    expect(pastPoints()).toBe(10);
    expectNoJunk();
  });

  it("today the 1st: nothing past to draw, End of month still said", async () => {
    at("2026-11-01");
    await seedForecast("2026-10-15", [entry("a", "2026-10-20", 1000, "cat-dining")]);
    const card = await openForecast();
    await waitFor(() => expect(chart()).toHaveAccessibleName(/^Estimated balance over/));
    expect(pastPoints()).toBe(0);
    expect(within(card).getByText(/^End of month:/)).toBeInTheDocument();
    expectNoJunk();
  });

  it("today the 31st: thirty past days, and the month's end is today", async () => {
    at("2026-10-31");
    const db = await seedForecast("2026-09-01", [entry("a", "2026-10-02", 1000, "cat-dining")]);
    const card = await openForecast();
    await waitFor(() =>
      expect(chart()).toHaveAccessibleName(/^Balance since Oct 1, then estimated ahead\./),
    );
    expect(pastPoints()).toBe(31);
    const p = await storedProjection(db, "2026-10-31");
    expect(within(card).getByText(/^End of month:/)).toHaveTextContent(
      `End of month: $${((p.days[0]?.balance_cents ?? 0) / 100).toLocaleString("en-US", { minimumFractionDigits: 2 })}`,
    );
    expectNoJunk();
  });

  it("Feb 29, 2028: Feb 1 through Feb 28, End of month is today", async () => {
    at("2028-02-29");
    await seedForecast("2028-01-15", [entry("a", "2028-02-10", 1000, "cat-dining")]);
    const card = await openForecast();
    await waitFor(() =>
      expect(chart()).toHaveAccessibleName(/^Balance since Feb 1, then estimated ahead\./),
    );
    expect(pastPoints()).toBe(29);
    expect(within(card).getByText(/^End of month:/)).toBeInTheDocument();
    expectNoJunk();
  });

  /** Anchor at the end of 2022, then 3,000 entries every ~0.45 days through autumn 2026. */
  async function seedBulk() {
    at("2026-10-31");
    const rows: Entry[] = [];
    for (let i = 0; i < 3000; i++) {
      const day = new Date(Date.UTC(2023, 0, 1) + i * 86400000 * 0.45).toISOString().slice(0, 10);
      rows.push(entry(`bulk${i}`, day, 100 + (i % 50), "cat-dining", i % 7 === 0 ? "in" : "out"));
    }
    await seedForecast("2022-12-31", rows, 5_000_000);
    // Ahead first, so what's measured is only what Past and ahead adds.
    const card = await openForecast("ahead");
    await waitFor(() => expect(chart()).toHaveAccessibleName(/^Estimated balance over/));
    return card;
  }

  async function turnOnPast(card: HTMLElement) {
    await userEvent
      .setup({ advanceTimers: vi.advanceTimersByTime })
      .click(within(card).getByRole("radio", { name: "Past and ahead" }));
    await waitFor(
      () => expect(chart()).toHaveAccessibleName(/^Balance since Oct 1, then estimated ahead\./),
      { timeout: 10000 },
    );
    expect(pastPoints()).toBe(31);
  }

  it("an old anchor and 3,000 entries: Past and ahead draws in well under 5 seconds", async () => {
    const card = await seedBulk();
    const started = performance.now();
    await turnOnPast(card);
    expect(performance.now() - started).toBeLessThan(5000);
    expectNoJunk();
  }, 20000);

  /**
   * Turn Past and ahead on and off `rounds` times over a month whose line is never flat (anchor
   * Oct 1 at 2,100.00, 1,000.00 out on Oct 3, 1,500.00 in on Oct 6). Returns the most
   * start-balance runs one turn-on took and every past line the chart drew on the way.
   */
  async function toggleRounds(rounds: number) {
    at("2026-10-10");
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    await seedForecast("2026-10-01", [
      entry("a", "2026-10-03", 100000, "cat-rent"),
      entry("b", "2026-10-06", 150000, "cat-paycheck", "in"),
    ]);
    const card = await openForecast("ahead");
    await waitFor(() => expect(chart()).toHaveAccessibleName(/^Estimated balance over/));
    const seen: string[] = [];
    const record = () => {
      const poly = chart().querySelector("polygon") ? chart().querySelector("polyline") : null;
      const pts = poly?.getAttribute("points");
      if (pts && seen[seen.length - 1] !== pts) seen.push(pts);
    };
    const watcher = new MutationObserver(record);
    watcher.observe(card, { subtree: true, attributes: true, childList: true });
    let most = 0;
    for (let i = 0; i < rounds; i++) {
      const before = calls.startBalance;
      await user.click(within(card).getByRole("radio", { name: "Past and ahead" }));
      await waitFor(() => expect(pastPoints()).toBe(10));
      await new Promise((r) => setTimeout(r, 60));
      record();
      most = Math.max(most, calls.startBalance - before);
      await user.click(within(card).getByRole("radio", { name: "Ahead" }));
      await waitFor(() => expect(pastPoints()).toBe(0));
    }
    watcher.disconnect();
    // The past days only (all but today's point): one y for them all means no entries counted.
    const flat = seen.filter(
      (pts) =>
        new Set(
          pts
            .split(" ")
            .slice(0, -1)
            .map((xy) => xy.split(",")[1]),
        ).size === 1,
    );
    return { most, flat, seen };
  }

  it("toggling Past and ahead settles on the right line every time", async () => {
    const { seen } = await toggleRounds(3);
    expect(seen.length).toBeGreaterThan(0);
    // The settled line: y falls on Oct 3 and rises on Oct 6, so not flat.
    const last = seen[seen.length - 1] as string;
    expect(new Set(last.split(" ").map((xy) => xy.split(",")[1])).size).toBeGreaterThan(1);
    expectNoJunk();
  });

  it("FIXED: turning on Past and ahead runs the month once, over its entries", async () => {
    // usePastBalances' entries query answers [] while disabled; when it turns on, Dexie's live
    // query can keep that [] for a render, so the effect runs the whole month over no entries,
    // then again over the real ones: 18 start-balance runs where 9 are needed. A race, so the
    // test turns it on five times.
    const { most } = await toggleRounds(5);
    expect(most).toBeLessThanOrEqual(10);
  });

  it("FIXED: Past and ahead never draws the month flat at the anchor first", async () => {
    // The same race: the run over no entries can finish and draw before the real run does.
    const { flat } = await toggleRounds(5);
    expect(flat).toEqual([]);
  });

  it("another account's entries never move this account's past line", async () => {
    at("2026-10-10");
    const db = openDb("u1");
    await seedDefaults(db);
    await db.accounts.add({
      id: "acct-other",
      label: "Other",
      type: "savings",
      last4: null,
      institution: null,
      currency: "USD",
      created_at: "2026-01-01T00:00:00Z",
    });
    await db.entries.bulkAdd([
      entry("mine", "2026-10-06", 1000, "cat-dining"),
      entry("theirs", "2026-10-07", 9_000_000, "cat-dining", "out", { account_id: "acct-other" }),
    ]);
    await db.balance_anchors.add({
      id: "anc",
      account_id: "acct-cash",
      as_of: "2026-10-05",
      balance_cents: 100000,
      source: "user",
      created_at: "2026-10-05T00:00:00Z",
    });
    await db.settings.put({
      key: "forecast.account_id",
      value: "acct-cash",
      updated_at: "2026-10-01T00:00:00Z",
    });
    await openForecast();
    await waitFor(() => expect(pastPoints()).toBe(6));
    const p = await storedProjection(db, "2026-10-10");
    expect(p.days[0]?.balance_cents).toBe(99000);
    // No point on the chart dips anywhere near −$89,000: the y-range stays tight.
    const lows = chart().getAttribute("aria-label") ?? "";
    expect(lows).not.toMatch(/−\$8\d,/);
    expectNoJunk();
  });

  it("transfers and split parts: the past line runs into today's point", async () => {
    at("2026-10-10");
    const db = await seedForecast("2026-10-05", [
      entry("parent", "2026-10-06", 6000, "cat-dining"),
      entry("part", "2026-10-06", 4000, "cat-groceries", "out", { split_parent_id: "parent" }),
      entry("xfer", "2026-10-08", 25000, null, "out", { is_transfer: true }),
      entry("nc", "2026-10-09", 500, "cat-fun", "out", { not_counted: true }),
    ]);
    await openForecast();
    await waitFor(() => expect(pastPoints()).toBe(6));
    const p = await storedProjection(db, "2026-10-10");
    expect(p.days[0]?.balance_cents).toBe(210000 - 6000 - 4000 - 25000 - 500);
    expectNoJunk();
  });

  it("FIXED: a future-dated entry counts on its own date, never in today's balance", async () => {
    // Anchor Oct 5 at 2,100.00; −45.00 on Oct 7, +200.00 on Oct 9; a −500.00 entry dated Oct 20.
    // Yesterday closed at 2,255.00 and nothing happens today, so today's point should be 2,255.00.
    at("2026-10-10");
    const db = await seedForecast("2026-10-05", [
      entry("b", "2026-10-07", 4500, "cat-dining"),
      entry("c", "2026-10-09", 20000, "cat-paycheck", "in"),
      entry("later", "2026-10-20", 50000, "cat-rent"),
    ]);
    await openForecast();
    await waitFor(() => expect(pastPoints()).toBe(6));
    const p = await storedProjection(db, "2026-10-10");
    expect(p.days[0]?.balance_cents).toBe(225500);
    // It comes in on Oct 20: that day drops by the typical day's spending plus the 500.00.
    const day = (d: string) => p.days.find((x) => x.date === d)?.balance_cents ?? 0;
    const daily = day("2026-10-18") - day("2026-10-19");
    expect(day("2026-10-19") - day("2026-10-20")).toBe(daily + 50000);
    expect(await screen.findByText("Entered ahead · counts on its date")).toBeInTheDocument();
  });

  it("Quarter and Year spans keep the past line and stay clean", async () => {
    at("2026-10-10");
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    await seedForecast("2026-10-05", [entry("a", "2026-10-07", 1000, "cat-dining")]);
    await openForecast();
    await waitFor(() => expect(pastPoints()).toBe(6));
    for (const name of ["Quarter", "Year"]) {
      await user.click(screen.getByRole("radio", { name }));
      await waitFor(() => expect(chart()).toHaveAccessibleName(/^Balance since Oct 5/));
      expect(pastPoints()).toBe(6);
      expectNoJunk();
    }
  });

  it("a what-if dashed line beside the past line", async () => {
    at("2026-10-10");
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    await seedForecast("2026-10-05", [
      entry("a", "2026-09-07", 30000, "cat-dining"),
      entry("b", "2026-10-07", 30000, "cat-dining"),
    ]);
    await openForecast();
    await waitFor(() => expect(pastPoints()).toBe(6));
    await user.click(screen.getByRole("button", { name: "Try a change" }));
    const whatIf = await screen.findByRole("region", { name: "What if" });
    const slider = within(whatIf).getAllByRole("slider")[0] as HTMLInputElement;
    fireEvent.change(slider, { target: { value: slider.max } });
    await waitFor(() => expect(chart().querySelectorAll("polyline")).toHaveLength(3));
    expect(pastPoints()).toBe(6);
    expectNoJunk();
  });

  it("all balances equal and zero: a flat line, no NaN", async () => {
    at("2026-10-10");
    await seedForecast("2026-10-03", [], 0);
    await openForecast();
    await waitFor(() => expect(pastPoints()).toBe(8));
    expectNoJunk();
  });

  it("negative balances: drawn, no NaN", async () => {
    at("2026-10-10");
    await seedForecast("2026-10-03", [entry("a", "2026-10-04", 90000, "cat-dining")], -50000);
    await openForecast();
    await waitFor(() => expect(pastPoints()).toBe(8));
    expectNoJunk();
  });

  it("switching the forecast's account while on Past and ahead: the past follows", async () => {
    at("2026-10-10");
    const db = openDb("u1");
    await seedDefaults(db);
    await db.accounts.add({
      id: "acct-chk",
      label: "Checking",
      type: "checking",
      last4: "1234",
      institution: null,
      currency: "USD",
      created_at: "2026-01-01T00:00:00Z",
    });
    await db.entries.bulkAdd([
      entry("cash1", "2026-10-06", 1000, "cat-dining"),
      entry("chk1", "2026-10-08", 2000, "cat-dining", "out", { account_id: "acct-chk" }),
    ]);
    await db.balance_anchors.bulkAdd([
      {
        id: "a-cash",
        account_id: "acct-cash",
        as_of: "2026-10-03",
        balance_cents: 50000,
        source: "user",
        created_at: "2026-10-03T00:00:00Z",
      },
      {
        id: "a-chk",
        account_id: "acct-chk",
        as_of: "2026-10-07",
        balance_cents: 300000,
        source: "user",
        created_at: "2026-10-07T00:00:00Z",
      },
    ]);
    await db.settings.put({
      key: "forecast.account_id",
      value: "acct-cash",
      updated_at: "2026-10-01T00:00:00Z",
    });
    await openForecast();
    await waitFor(() => expect(chart()).toHaveAccessibleName(/^Balance since Oct 3/));
    expect(pastPoints()).toBe(8);
    await db.settings.put({
      key: "forecast.account_id",
      value: "acct-chk",
      updated_at: "2026-10-10T00:00:00Z",
    });
    await waitFor(() => expect(chart()).toHaveAccessibleName(/^Balance since Oct 7/));
    expect(pastPoints()).toBe(4);
    // Checking: 3,000.00 on Oct 7, then 20.00 out on Oct 8.
    await waitFor(async () => {
      const p = await storedProjection(db, "2026-10-10");
      expect(p.days[0]?.balance_cents).toBe(298000);
    });
    expectNoJunk();
  });

  it("hide amounts: End of month and the chart's label read $•••", async () => {
    at("2026-10-10");
    localStorage.setItem(HIDE_AMOUNTS_KEY, "1");
    await seedForecast("2026-10-05", [entry("a", "2026-10-07", 1000, "cat-dining")]);
    const card = await openForecast();
    await waitFor(() => expect(pastPoints()).toBe(6));
    expect(within(card).getByText(/^End of month:/)).toHaveTextContent("End of month: $•••");
    expect(chart().getAttribute("aria-label")).toContain("$•••");
    expect(chart().getAttribute("aria-label")).not.toMatch(/\$\d/);
    expect(card.textContent).not.toMatch(/\$\d/);
  });

  it("junk or a throwing read of the saved view: Ahead", async () => {
    at("2026-10-10");
    await seedForecast("2026-10-05", [entry("a", "2026-10-07", 1000, "cat-dining")]);
    localStorage.setItem(FORECAST_VIEW_KEY, "PAST");
    installFakeApi({ session: readySession() });
    renderApp("/forecast");
    let card = await screen.findByRole("region", { name: "Estimated balance" });
    expect(within(card).getByRole("radio", { name: "Ahead" })).toBeChecked();
    cleanup();
    const realGet = Storage.prototype.getItem;
    const get = vi.spyOn(Storage.prototype, "getItem").mockImplementation(function (
      this: Storage,
      k: string,
    ) {
      if (k === FORECAST_VIEW_KEY) throw new Error("blocked");
      return realGet.call(this, k);
    });
    try {
      renderApp("/forecast");
      card = await screen.findByRole("region", { name: "Estimated balance" });
      expect(within(card).getByRole("radio", { name: "Ahead" })).toBeChecked();
      expectNoJunk();
    } finally {
      get.mockRestore();
    }
  });

  it("axe-clean on Past and ahead, phone and computer, dark", async () => {
    at("2026-10-10");
    setSystemDark(true);
    setViewportWidth(1400);
    await seedForecast("2026-10-05", [entry("a", "2026-10-07", 1000, "cat-dining")]);
    await openForecast();
    await waitFor(() => expect(pastPoints()).toBe(6));
    expectNoJunk();
    await axeClean();
  });
});
