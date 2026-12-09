/**
 * QA, December 8, 2026: negative tests for Home's Money flow and Covered until cards and their
 * places in Customize Home. Made-up data only. A test named "DEFECT:" is `it.fails`: it pins a
 * defect found on main and turns red (as an unexpected pass) once the defect is fixed.
 */
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import axe from "axe-core";
import { type Category, type Entry, openDb, seedDefaults } from "../../src/data/db.ts";
import { buildFlow, layoutFlow } from "../../src/features/flow/flow.ts";
import { PLANNED_SETTING } from "../../src/features/forecast/planned.ts";
import { COVERED_VIEW_KEY } from "../../src/features/home/CoveredCard.tsx";
import { DEFAULT_ORDER, normalizeLayout } from "../../src/features/home/homeLayout.ts";
import { HIDE_AMOUNTS_KEY } from "../../src/lib/hideAmounts.ts";
import { installFakeApi, readySession } from "../fakeApi.ts";
import { renderApp } from "../render.tsx";
import { setViewportWidth } from "../setup.ts";

const TODAY = new Date("2026-10-10T12:00:00");
const TODAY_ISO = "2026-10-10";

let n = 0;
function entry(
  cents: number,
  direction: "in" | "out",
  category: string | null,
  extra: Partial<Entry> = {},
): Entry {
  n += 1;
  const id = `e${n}`;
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
    ...extra,
  } as Entry;
}

async function seed(entries: Entry[] = [], categories: Category[] = []) {
  const db = openDb("u1");
  await seedDefaults(db);
  if (categories.length) await db.categories.bulkPut(categories);
  if (entries.length) await db.entries.bulkAdd(entries);
  return db;
}

interface ForecastSeed {
  anchorCents?: number | null;
  anchorDate?: string;
  pay?: boolean;
  plans?: { cents: number; date: string }[];
  bufferCents?: number;
}

async function seedForecast(db: ReturnType<typeof openDb>, f: ForecastSeed = {}) {
  const { anchorCents = 100000, anchorDate = TODAY_ISO, pay = true, plans = [] } = f;
  if (anchorCents !== null)
    await db.balance_anchors.add({
      id: "a1",
      account_id: "acct-cash",
      as_of: anchorDate,
      balance_cents: anchorCents,
      source: "user",
      created_at: `${anchorDate}T00:00:00Z`,
    });
  if (pay)
    await db.settings.put({
      key: "pay",
      value: {
        amount_cents: 245000,
        frequency: "biweekly",
        next_payday: "2026-10-30",
        monthly_cents: 530833,
      },
      updated_at: "2026-10-09T00:00:00Z",
    });
  if (plans.length)
    await db.settings.put({
      key: PLANNED_SETTING,
      value: plans.map((p, i) => ({ id: `p${i}`, label: "Car repair", ...p })),
      updated_at: "2026-10-09T00:00:00Z",
    });
  if (f.bufferCents !== undefined)
    await db.settings.put({
      key: "forecast.buffer_cents",
      value: f.bufferCents,
      updated_at: "2026-10-09T00:00:00Z",
    });
}

/** Every text and every attribute of every element under `root`, for NaN-style leaks. */
function badBits(root: Element): string[] {
  const out: string[] = [];
  const bad = /NaN|Infinity|undefined|\[object Object\]/;
  if (bad.test(root.textContent ?? "")) out.push(`text: ${root.textContent}`);
  for (const el of [root, ...root.querySelectorAll("*")])
    for (const a of el.attributes)
      if (bad.test(a.value)) out.push(`${el.tagName}[${a.name}]=${a.value}`);
  return out;
}

/** A visible dollar amount anywhere (text or attribute), with Hide amounts on there must be none. */
function shownAmounts(root: Element): string[] {
  const out: string[] = [];
  const re = /\$\s?[0-9]/;
  if (re.test(root.textContent ?? "")) out.push(`text: ${root.textContent}`);
  for (const el of [root, ...root.querySelectorAll("*")])
    for (const a of el.attributes) if (re.test(a.value)) out.push(`${el.tagName}[${a.name}]`);
  return out;
}

/** Rects of an SVG that start above it or end below it. */
function outsideSvg(svg: SVGSVGElement): string[] {
  const h = Number(svg.getAttribute("height"));
  return [...svg.querySelectorAll("rect")]
    .filter((r) => {
      const y = Number(r.getAttribute("y"));
      const rh = Number(r.getAttribute("height"));
      return y < -0.5 || y + rh > h + 0.5;
    })
    .map(
      (r) => `${r.getAttribute("class")} y=${r.getAttribute("y")} h=${r.getAttribute("height")}`,
    );
}

const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

const flowCard = () => screen.findByRole("region", { name: "Money flow" });
const coveredCard = () => screen.findByRole("region", { name: "Covered until" });

async function homeReady() {
  return screen.findByRole("button", { name: "Customize Home" });
}

async function noCrash() {
  expect(screen.queryByText("Something went wrong")).toBeNull();
  expect(screen.queryByText("Stuck")).toBeNull();
}

function stubBoxWidth(width: number) {
  class RO {
    cb: ResizeObserverCallback;
    constructor(cb: ResizeObserverCallback) {
      this.cb = cb;
    }
    observe(el: Element) {
      this.cb(
        [{ target: el, contentRect: { width } as DOMRectReadOnly } as ResizeObserverEntry],
        this as unknown as ResizeObserver,
      );
    }
    unobserve() {}
    disconnect() {}
  }
  vi.stubGlobal("ResizeObserver", RO);
}

async function axeClean(root: Element) {
  const results = await axe.run(root, { rules: { "color-contrast": { enabled: false } } });
  const summary = results.violations.map(
    (v) => `${v.id}: ${v.help} ${v.nodes.map((x) => x.target.join(" ")).join(" | ")}`,
  );
  expect(summary).toEqual([]);
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(TODAY);
  localStorage.removeItem(COVERED_VIEW_KEY);
  localStorage.removeItem(HIDE_AMOUNTS_KEY);
  document.documentElement.removeAttribute("data-simple");
  setViewportWidth(390);
  installFakeApi({ session: readySession() });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.removeItem(HIDE_AMOUNTS_KEY);
  localStorage.removeItem(COVERED_VIEW_KEY);
  setViewportWidth(390);
});

// ---------------------------------------------------------------------------------------------
// Money flow
// ---------------------------------------------------------------------------------------------

describe("QA: Home's Money flow under odd months", () => {
  it("no entries: no flow card, This month says Nothing yet", async () => {
    await seed();
    renderApp("/");
    await homeReady();
    expect(await screen.findByText("Nothing yet")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Money flow" })).toBeNull();
    await noCrash();
  });

  it("only transfers: no flow card", async () => {
    await seed([
      entry(50000, "out", null, { is_transfer: true }),
      entry(50000, "in", null, { is_transfer: true, account_id: "acct-cash" }),
    ]);
    renderApp("/");
    expect(await screen.findByText("Only transfers so far")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Money flow" })).toBeNull();
    await noCrash();
  });

  it("only money in: Saved, nothing spent, 100% kept, no NaN", async () => {
    await seed([entry(300000, "in", "cat-paycheck")]);
    renderApp("/");
    const card = await flowCard();
    expect(within(card).getByText("Saved")).toBeInTheDocument();
    expect(card).toHaveTextContent("Nothing spent yet this month.");
    await waitFor(() => expect(card).toHaveTextContent("100%Kept of pay"));
    expect(badBits(card)).toEqual([]);
    expect(outsideSvg(card.querySelector("svg") as SVGSVGElement)).toEqual([]);
  });

  it("only money out (nothing in): no flow card, This month says Over", async () => {
    await seed([entry(20000, "out", "cat-dining")]);
    renderApp("/");
    await screen.findByText("$200.00 over");
    expect(screen.queryByRole("region", { name: "Money flow" })).toBeNull();
    await noCrash();
  });

  it("more out than in: Over leads, the line names the gap, Kept tile reads Over", async () => {
    await seed([entry(100000, "in", "cat-paycheck"), entry(150000, "out", "cat-rent")]);
    renderApp("/");
    const card = await flowCard();
    expect(within(card).getAllByText("Over").length).toBeGreaterThan(0);
    expect(card).toHaveTextContent("$500.00 more went out than came in.");
    expect(card).toHaveTextContent("OverKept of pay");
    expect(card.textContent).not.toMatch(/-\d+%/);
    expect(badBits(card)).toEqual([]);
    expect(outsideSvg(card.querySelector("svg") as SVGSVGElement)).toEqual([]);
  });

  it("uncategorized only: offers to sort, no NaN", async () => {
    await seed([entry(100000, "in", "cat-paycheck"), entry(30000, "out", null)]);
    renderApp("/");
    const card = await flowCard();
    expect(within(card).getByRole("link", { name: "Sort what has no category" })).toHaveAttribute(
      "href",
      "/review",
    );
    await waitFor(() => expect(card).toHaveTextContent("30¢"));
    expect(card).toHaveTextContent("of each dollar goes to Uncategorized.");
    expect(badBits(card)).toEqual([]);
  });

  it("thirty categories: five drawn, the rest as Everything else, everything inside the picture", async () => {
    const cats: Category[] = Array.from({ length: 30 }, (_, i) => ({
      id: `own-${String(i).padStart(2, "0")}`,
      name: `Cat ${i}`,
      kind: "expense",
      bucket: i % 2 ? "want" : "need",
      is_default: false,
      sort: 200 + i,
    })) as Category[];
    await seed(
      [
        entry(5000000, "in", "cat-paycheck"),
        ...cats.map((c, i) => entry(1000 * (i + 1), "out", c.id)),
      ],
      cats,
    );
    renderApp("/");
    const card = await flowCard();
    const svg = card.querySelector("svg") as SVGSVGElement;
    expect(svg).toHaveAccessibleName(/Everything else/);
    expect(badBits(card)).toEqual([]);
    expect(outsideSvg(svg)).toEqual([]);
  });

  it("very long, RTL and emoji names: shortened, never NaN", async () => {
    const cats = [
      ["own-long", "A".repeat(200), "need"],
      ["own-rtl", "مطعم ومقهى الحي القديم في المدينة", "want"],
    ].map(([id, name, bucket]) => ({
      id,
      name,
      kind: "expense",
      bucket,
      is_default: false,
      sort: 300,
    })) as Category[];
    await seed(
      [
        entry(500000, "in", "cat-paycheck"),
        entry(40000, "out", "own-long"),
        entry(30000, "out", "own-rtl"),
      ],
      cats,
    );
    renderApp("/");
    const card = await flowCard();
    const labels = [...card.querySelectorAll("svg text.flow__label")].map((t) => t.textContent);
    expect(labels.some((l) => l === `${"A".repeat(15)}…`)).toBe(true);
    expect(badBits(card)).toEqual([]);
  });

  it("FIXED: an emoji category name is cut through the middle of an emoji in the chart label", async () => {
    // 🍕 is two UTF-16 units; slice(0, 15) keeps 7½ of them and leaves half a character.
    const cats = [
      {
        id: "own-pizza",
        name: "🍕".repeat(12),
        kind: "expense",
        bucket: "want",
        is_default: false,
        sort: 300,
      },
    ] as Category[];
    await seed([entry(500000, "in", "cat-paycheck"), entry(40000, "out", "own-pizza")], cats);
    renderApp("/");
    const card = await flowCard();
    const labels = [...card.querySelectorAll("svg text.flow__label")].map(
      (t) => t.textContent ?? "",
    );
    expect(labels.filter((l) => LONE_SURROGATE.test(l))).toEqual([]);
  });

  it("Don't count entries stay out of the flow", async () => {
    await seed([
      entry(100000, "in", "cat-paycheck"),
      entry(20000, "out", "cat-dining"),
      entry(9000000, "out", "cat-shopping", { not_counted: true }),
    ]);
    renderApp("/");
    const card = await flowCard();
    await waitFor(() => expect(card).toHaveTextContent("20¢"));
    expect(card).toHaveTextContent("of each dollar goes to Dining.");
    expect(card.textContent).not.toContain("Shopping");
    expect(card.textContent).not.toContain("$90,000");
  });

  it("a split entry counts its parts once (the parent keeps its own share)", async () => {
    // A $100 dinner split: the parent keeps $60 (Dining), its part $40 is Fun.
    const parent = entry(6000, "out", "cat-dining");
    await seed([
      entry(100000, "in", "cat-paycheck"),
      parent,
      entry(4000, "out", "cat-fun", { split_parent_id: parent.id }),
    ]);
    renderApp("/");
    const card = await flowCard();
    await waitFor(() => expect(card).toHaveTextContent("$900.00Kept"));
    expect(badBits(card)).toEqual([]);
  });

  it("an entry dated later this month does not crash the card", async () => {
    await seed([
      entry(100000, "in", "cat-paycheck"),
      entry(20000, "out", "cat-dining", { date: "2026-10-28" }),
    ]);
    renderApp("/");
    const card = await flowCard();
    expect(badBits(card)).toEqual([]);
    await noCrash();
  });

  it("FIXED: a refund bigger than a category's spending pushes the right-hand bands past the picture", async () => {
    // In $1,000; Groceries $500 out; a $300 Dining refund (no Dining spend this month).
    // Out = $200, so left over is $800; the right side draws $500 + $800 = $1,300 on a
    // $1,000 scale, and its bottom node falls below the SVG.
    await seed([
      entry(100000, "in", "cat-paycheck"),
      entry(50000, "out", "cat-groceries"),
      entry(30000, "in", "cat-dining"),
    ]);
    renderApp("/");
    const card = await flowCard();
    await waitFor(() => expect(card).toHaveTextContent("$800.00Kept"));
    expect(outsideSvg(card.querySelector("svg") as SVGSVGElement)).toEqual([]);
  });

  it("FIXED: buildFlow's two sides stop adding up when a category nets negative (refunds)", () => {
    const cats = new Map<string, Category>([
      ["g", { id: "g", name: "Groceries", kind: "expense", bucket: "need" } as Category],
      ["d", { id: "d", name: "Dining", kind: "expense", bucket: "want" } as Category],
    ]);
    const flow = buildFlow(
      {
        in_cents: 100000,
        out_cents: 20000,
        by_category: [
          { category_id: "g", out_cents: 50000 },
          { category_id: "d", out_cents: -30000 },
        ],
      },
      cats,
    );
    if (!flow) throw new Error("no flow");
    const uses = flow.uses.reduce((s, u) => s + u.cents, 0);
    const sources = flow.sources.reduce((s, u) => s + u.cents, 0);
    expect(uses).toBe(sources);
    const { right } = layoutFlow(flow, 200, 8);
    const last = right.at(-1);
    expect((last?.top ?? 0) + (last?.h ?? 0)).toBeLessThanOrEqual(200);
  });

  it("wide card (three columns): no NaN, every node inside the picture", async () => {
    stubBoxWidth(700);
    setViewportWidth(1400);
    await seed([
      entry(500000, "in", "cat-paycheck"),
      entry(150000, "out", "cat-rent"),
      entry(30000, "out", "cat-dining"),
      entry(20000, "out", null),
      entry(40000, "out", "cat-savings"),
    ]);
    renderApp("/");
    const card = await flowCard();
    const svg = () => card.querySelector("svg") as SVGSVGElement;
    await waitFor(() => expect(svg()).toHaveAccessibleName(/^Where it went:/));
    expect(badBits(card)).toEqual([]);
    expect(outsideSvg(svg())).toEqual([]);
  });

  it("narrow phone (320): no NaN", async () => {
    setViewportWidth(320);
    await seed([entry(100000, "in", "cat-paycheck"), entry(50000, "out", "cat-rent")]);
    renderApp("/");
    const card = await flowCard();
    expect(badBits(card)).toEqual([]);
  });

  it("Hide amounts: every amount reads $••• in the card and its picture (narrow)", async () => {
    localStorage.setItem(HIDE_AMOUNTS_KEY, "1");
    await seed([
      entry(100000, "in", "cat-paycheck"),
      entry(150000, "out", "cat-rent"),
      entry(10000, "out", "cat-dining"),
    ]);
    renderApp("/");
    const card = await flowCard();
    await waitFor(() => expect(card).toHaveTextContent("more went out than came in."));
    expect(card).toHaveTextContent("$•••");
    expect(shownAmounts(card)).toEqual([]);
  });

  it("Hide amounts: every amount reads $••• in the wide three-column picture", async () => {
    stubBoxWidth(700);
    localStorage.setItem(HIDE_AMOUNTS_KEY, "1");
    await seed([
      entry(500000, "in", "cat-paycheck"),
      entry(150000, "out", "cat-rent"),
      entry(30000, "out", "cat-dining"),
    ]);
    renderApp("/");
    const card = await flowCard();
    await waitFor(() => expect(card.querySelector("svg")).toHaveAccessibleName(/^Where it went:/));
    expect(shownAmounts(card)).toEqual([]);
  });

  it("Simple layout: the card still draws, no NaN", async () => {
    localStorage.setItem("stackd.simple", "1");
    try {
      await seed([entry(100000, "in", "cat-paycheck"), entry(50000, "out", "cat-rent")]);
      renderApp("/");
      const card = await flowCard();
      expect(document.documentElement.getAttribute("data-simple")).toBe("1");
      expect(badBits(card)).toEqual([]);
    } finally {
      localStorage.removeItem("stackd.simple");
    }
  });

  it("huge but legal amounts (in 1¢, out 2^50¢): no crash and Home keeps its other cards", async () => {
    const got = await homeWithRejectionsCaught(
      [entry(1, "in", "cat-paycheck"), entry(2 ** 50, "out", "cat-rent")],
      (r) => r.length >= 1 || screen.queryByRole("region", { name: "Money flow" }) !== null,
    );
    expect(got.stuck).toBe(false);
    expect(got.recent).toBe(true);
    expect(got.flowBad).toEqual([]);
  });

  it("FIXED: in 1¢ and out 2^50¢, Money flow's share sum rejects unhandled (too_large)", async () => {
    // useFlow asks ratioBps(top category, in) = 2^50 × 10000 ÷ 1 (useFlow.ts:74) and
    // ratioBps(kept, in) (useFlow.ts:55), both past 2^53 − 1: the engine answers too_large and
    // neither `void` promise catches it (useHome.ts:165 does the same on Home).
    const got = await homeWithRejectionsCaught(
      [entry(1, "in", "cat-paycheck"), entry(2 ** 50, "out", "cat-rent")],
      (r) => r.length >= 1,
    );
    expect(got.rejections).toEqual([]);
  });

  it("amounts summing past 2^53−1¢ (engine says too_large): Home never shows Stuck", async () => {
    const got = await homeWithRejectionsCaught(tooLarge(), (r) => r.length >= 2);
    expect(got.stuck).toBe(false);
    expect(got.recent).toBe(true);
    expect(got.flowBad).toEqual([]);
  });

  it("FIXED: past 2^53−1¢ This month says Adding up your month… forever, the rejection unhandled", async () => {
    // useMonthTotals rethrows the engine's too_large (`.catch(ignoreClosed)`), so totals stay
    // null: Home reads that as still loading and the promise rejects with nobody listening.
    const got = await homeWithRejectionsCaught(tooLarge(), (r) => r.length >= 2);
    expect(got.rejections).toEqual([]);
    expect(got.addingUp).toBe(false);
  });
});

function tooLarge(): Entry[] {
  const big = Number.MAX_SAFE_INTEGER - 10;
  return [
    entry(big, "in", "cat-paycheck"),
    entry(big, "in", "cat-side-income"),
    entry(big, "out", "cat-rent"),
  ];
}

/**
 * Home over the given entries with Vitest's own unhandled-rejection listeners set aside, so a
 * defect is recorded here instead of failing the whole file. Waits until `done` (or 5 s), then
 * unmounts and lets anything in flight answer before Vitest listens again.
 */
async function homeWithRejectionsCaught(entries: Entry[], done: (r: string[]) => boolean) {
  const saved = process.listeners("unhandledRejection");
  process.removeAllListeners("unhandledRejection");
  const rejections: string[] = [];
  const collect = (reason: unknown) => {
    rejections.push((reason as { code?: string })?.code ?? String(reason));
  };
  process.on("unhandledRejection", collect);
  let view: ReturnType<typeof renderApp> | null = null;
  try {
    await seed(entries);
    view = renderApp("/");
    await homeReady();
    for (let i = 0; i < 20 && !done(rejections); i++)
      await act(async () => {
        await new Promise((r) => setTimeout(r, 100));
      });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 300));
    });
    const flow = screen.queryByRole("region", { name: "Money flow" });
    return {
      rejections: [...rejections],
      stuck:
        screen.queryByText("Something went wrong") !== null || screen.queryByText("Stuck") !== null,
      recent: screen.queryByRole("heading", { name: "Recent entries" }) !== null,
      flowBad: flow ? badBits(flow) : [],
      addingUp: screen.queryByText("Adding up your month…") !== null,
    };
  } finally {
    view?.unmount();
    await new Promise((r) => setTimeout(r, 500));
    process.off("unhandledRejection", collect);
    for (const l of saved) process.on("unhandledRejection", l);
  }
}

describe("QA: (continued)", () => {
  it("the flow card's word never reads a negative cents share", async () => {
    await seed([entry(100000, "in", "cat-paycheck"), entry(100000, "out", "cat-rent")]);
    renderApp("/");
    const card = await flowCard();
    await waitFor(() => expect(card).toHaveTextContent("100¢"));
    expect(card.textContent).not.toMatch(/−\d+¢|-\d+¢/);
    expect(card).toHaveTextContent("0%Kept of pay");
  });
});

// ---------------------------------------------------------------------------------------------
// Covered until
// ---------------------------------------------------------------------------------------------

describe("QA: Covered until under odd forecasts", () => {
  it("hidden with no pay set", async () => {
    const db = await seed();
    await seedForecast(db, { pay: false });
    renderApp("/");
    await homeReady();
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(screen.queryByRole("region", { name: "Covered until" })).toBeNull();
  });

  it("below the cushion today: 0 days, says today, first cell red", async () => {
    const user = userEvent.setup();
    const db = await seed();
    await seedForecast(db, { anchorCents: 1000, bufferCents: 50000 });
    renderApp("/");
    const card = await coveredCard();
    expect(within(card).getByText("Short")).toBeInTheDocument();
    expect(card).toHaveTextContent("0 days");
    expect(card).toHaveTextContent("Below your cushion today.");
    await user.click(within(card).getByRole("radio", { name: "Days" }));
    const cells = card.querySelectorAll(".covered__day");
    expect(cells[0]).toHaveClass("covered__day--short");
    expect(card.querySelectorAll(".covered__day--ok")).toHaveLength(0);
    expect(badBits(card)).toEqual([]);
  });

  it("a negative balance: Short, 0 days, no NaN", async () => {
    const db = await seed();
    await seedForecast(db, { anchorCents: -250000 });
    renderApp("/");
    const card = await coveredCard();
    expect(card).toHaveTextContent("0 days");
    expect(badBits(card)).toEqual([]);
  });

  it("a cushion bigger than the balance: Short today", async () => {
    const db = await seed();
    await seedForecast(db, { anchorCents: 100000, bufferCents: 10000000 });
    renderApp("/");
    const card = await coveredCard();
    expect(card).toHaveTextContent("Below your cushion today.");
  });

  it.each([["2019-01-01"], ["2027-06-01"]])("an anchor dated %s: no NaN", async (anchorDate) => {
    const db = await seed();
    await seedForecast(db, { anchorDate });
    renderApp("/");
    await homeReady();
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });
    const card = screen.queryByRole("region", { name: "Covered until" });
    if (card) expect(badBits(card)).toEqual([]);
    await noCrash();
  });

  it("FIXED: never short, the picture ends a day before the date the line names", async () => {
    // Today Oct 10, the window runs to Nov 9: "Covered past Nov 9." but the bar's end label
    // (the window cut to `horizon` days) reads Nov 8.
    const db = await seed();
    await seedForecast(db);
    renderApp("/");
    const card = await coveredCard();
    expect(card).toHaveTextContent("Covered past Nov 9.");
    const labels = [...card.querySelectorAll("svg text")].map((t) => t.textContent);
    expect(labels).toContain("Nov 9");
  });

  it("FIXED: short on the window's last day, the Days picture draws no short day at all", async () => {
    // A $6,000 plan on Nov 9 (the window's last day) makes it the first short day: the card
    // says Short, 30 days, but the 30 cells drawn stop at Nov 8, so every one is green and
    // the picture reads "30 of 31 days covered, short from Nov 9".
    const user = userEvent.setup();
    const db = await seed();
    await seedForecast(db, { plans: [{ cents: 600000, date: "2026-11-09" }] });
    renderApp("/");
    const card = await coveredCard();
    expect(within(card).getByText("Short")).toBeInTheDocument();
    expect(card).toHaveTextContent("30 days");
    await user.click(within(card).getByRole("radio", { name: "Days" }));
    expect(within(card).getByRole("img")).toHaveAccessibleName(
      "30 of 31 days covered, short from Nov 9",
    );
    expect(card.querySelectorAll(".covered__day--short").length).toBeGreaterThan(0);
  });

  it.each([
    ["2026-11-01T12:00:00", "the 1st"],
    ["2026-10-31T12:00:00", "the 31st"],
    ["2028-02-29T12:00:00", "Feb 29 2028"],
    ["2026-12-31T12:00:00", "Dec 31 (the window crosses a year)"],
  ])("today %s (%s): no NaN in either picture", async (now) => {
    const user = userEvent.setup();
    vi.setSystemTime(new Date(now));
    const today = now.slice(0, 10);
    const db = await seed();
    await seedForecast(db, { anchorDate: today });
    // Pay due within the window, whatever today is.
    await db.settings.put({
      key: "pay",
      value: {
        amount_cents: 245000,
        frequency: "biweekly",
        next_payday: today,
        monthly_cents: 530833,
      },
      updated_at: "2026-10-09T00:00:00Z",
    });
    renderApp("/");
    const card = await coveredCard();
    expect(badBits(card)).toEqual([]);
    // Home may draw the card a second time on a month's first days: read it again each try.
    await waitFor(async () => {
      const shown = await coveredCard();
      const days = within(shown).getByRole("radio", { name: "Days" }) as HTMLInputElement;
      if (!days.checked) await user.click(days);
      expect(shown.querySelectorAll(".covered__day").length).toBeGreaterThan(20);
    });
    expect(badBits(await coveredCard())).toEqual([]);
  });

  it.each([["x"], ["null"], ["DAYS"], [" days"], ["y".repeat(100000)]])(
    "a saved view of %j reads as the bar",
    async (value) => {
      localStorage.setItem(COVERED_VIEW_KEY, value);
      const db = await seed();
      await seedForecast(db);
      renderApp("/");
      const card = await coveredCard();
      expect(within(card).getByRole("radio", { name: "Bar" })).toBeChecked();
      expect(card.querySelector(".covered__day")).toBeNull();
    },
  );

  it("localStorage that throws on read and write: the bar shows and Days still switches", async () => {
    const user = userEvent.setup();
    const db = await seed();
    await seedForecast(db);
    const get = Storage.prototype.getItem;
    const set = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(function (this: Storage, k) {
      if (k === COVERED_VIEW_KEY) throw new Error("denied");
      return get.call(this, k);
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, k, v) {
      if (k === COVERED_VIEW_KEY) throw new Error("denied");
      return set.call(this, k, v);
    });
    renderApp("/");
    const card = await coveredCard();
    expect(within(card).getByRole("radio", { name: "Bar" })).toBeChecked();
    await user.click(within(card).getByRole("radio", { name: "Days" }));
    // Read the card again: the forecast may have drawn it anew since.
    await waitFor(async () =>
      expect(within(await coveredCard()).getByRole("radio", { name: "Days" })).toBeChecked(),
    );
    expect((await coveredCard()).querySelectorAll(".covered__day")).toHaveLength(31);
    await noCrash();
  });

  it("switching Bar / Days twenty times lands on the last pick, saved", async () => {
    const user = userEvent.setup();
    const db = await seed();
    await seedForecast(db, { plans: [{ cents: 150000, date: "2026-10-22" }] });
    renderApp("/");
    const card = await coveredCard();
    for (let i = 0; i < 20; i++)
      await user.click(within(card).getByRole("radio", { name: i % 2 ? "Bar" : "Days" }));
    expect(within(card).getByRole("radio", { name: "Bar" })).toBeChecked();
    expect(localStorage.getItem(COVERED_VIEW_KEY)).toBe("bar");
    expect(card.querySelectorAll("svg")).toHaveLength(1);
    expect(within(card).getByRole("img")).toHaveAccessibleName("Covered 12 of 30 days");
  });

  it.each([[320], [1400]])("viewport %ipx: both pictures inside their box, no NaN", async (px) => {
    const user = userEvent.setup();
    setViewportWidth(px);
    stubBoxWidth(px === 320 ? 280 : 640);
    const db = await seed();
    await seedForecast(db, { plans: [{ cents: 150000, date: "2026-10-22" }] });
    renderApp("/");
    const card = await coveredCard();
    const svg = () => card.querySelector("svg") as SVGSVGElement;
    expect(badBits(card)).toEqual([]);
    const w = Number(svg().getAttribute("width"));
    for (const p of svg().querySelectorAll("path")) {
      const xs = (p.getAttribute("d") ?? "").match(/-?\d+(\.\d+)?/g)?.map(Number) ?? [];
      expect(Math.max(...xs.filter((_, i) => i % 2 === 0))).toBeLessThanOrEqual(w);
    }
    await user.click(within(card).getByRole("radio", { name: "Days" }));
    expect(badBits(card)).toEqual([]);
    const cells = [...svg().querySelectorAll("rect")];
    const right = Math.max(
      ...cells.map((r) => Number(r.getAttribute("x")) + Number(r.getAttribute("width"))),
    );
    expect(right).toBeLessThanOrEqual(Number(svg().getAttribute("width")) + 0.5);
  });

  it("Hide amounts on: Covered shows no dollar amount anywhere", async () => {
    localStorage.setItem(HIDE_AMOUNTS_KEY, "1");
    const db = await seed();
    await seedForecast(db, { plans: [{ cents: 150000, date: "2026-10-22" }] });
    renderApp("/");
    const card = await coveredCard();
    expect(shownAmounts(card)).toEqual([]);
  });

  it("axe: Home with Money flow and Covered (bar, then days) has no violations", async () => {
    const user = userEvent.setup();
    const db = await seed([entry(300000, "in", "cat-paycheck"), entry(50000, "out", "cat-rent")]);
    await seedForecast(db, { plans: [{ cents: 150000, date: "2026-10-22" }] });
    const { container } = renderApp("/");
    await flowCard();
    const card = await coveredCard();
    await axeClean(container);
    await user.click(within(card).getByRole("radio", { name: "Days" }));
    await axeClean(container);
  }, 20000);

  it("axe: the wide three-column flow and a 0-day Covered have no violations", async () => {
    stubBoxWidth(700);
    setViewportWidth(1400);
    const db = await seed([entry(300000, "in", "cat-paycheck"), entry(50000, "out", "cat-rent")]);
    await seedForecast(db, { anchorCents: -1000 });
    const { container } = renderApp("/");
    await flowCard();
    await coveredCard();
    await axeClean(container);
  }, 20000);
});

// ---------------------------------------------------------------------------------------------
// Customize Home with the two new cards
// ---------------------------------------------------------------------------------------------

describe("QA: Customize Home with flow and covered", () => {
  it.each([
    ["null", null],
    ["a string", "x"],
    ["a number", 42],
    ["an array", ["flow", "covered"]],
    ["order not an array", { order: "flow", hidden: "covered" }],
    ["order of numbers", { order: [1, 2, 3], hidden: [null] }],
  ])("heals a saved layout that is %s", (_, raw) => {
    const l = normalizeLayout(raw);
    expect(l.order).toEqual(DEFAULT_ORDER);
    expect(l.hidden).toEqual([]);
  });

  it("duplicates and unknown ids are dropped; flow and covered appear once each", () => {
    const l = normalizeLayout({
      order: ["covered", "covered", "nope", "flow", "flow", "kept"],
      hidden: ["flow", "flow", "nope"],
    });
    expect(l.order.filter((id) => id === "flow")).toHaveLength(1);
    expect(l.order.filter((id) => id === "covered")).toHaveLength(1);
    expect(new Set(l.order).size).toBe(DEFAULT_ORDER.length);
    expect(l.hidden).toEqual(["flow"]);
    // The person's order holds: covered before flow before kept.
    expect(l.order.indexOf("covered")).toBeLessThan(l.order.indexOf("flow"));
    expect(l.order.indexOf("flow")).toBeLessThan(l.order.indexOf("kept"));
  });

  it("a layout saved before Dec 8 gets flow and covered right after This month", () => {
    const old = DEFAULT_ORDER.filter((id) => id !== "flow" && id !== "covered");
    const l = normalizeLayout({ order: old, hidden: [] });
    const at = l.order.indexOf("kept");
    expect(l.order.slice(at, at + 3)).toEqual(["kept", "flow", "covered"]);
  });

  it("flow and covered switched off: neither draws on Home", async () => {
    const db = await seed([entry(300000, "in", "cat-paycheck"), entry(50000, "out", "cat-rent")]);
    await seedForecast(db);
    await db.settings.put({
      key: "home.layout",
      value: { order: DEFAULT_ORDER, hidden: ["flow", "covered"] },
      updated_at: "2026-10-09T00:00:00Z",
    });
    renderApp("/");
    await homeReady();
    await screen.findByText("$2,500.00 kept");
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(screen.queryByRole("region", { name: "Money flow" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Covered until" })).toBeNull();
  });

  it("junk saved under home.layout: Home still draws both cards", async () => {
    const db = await seed([entry(300000, "in", "cat-paycheck"), entry(50000, "out", "cat-rent")]);
    await seedForecast(db);
    await db.settings.put({
      key: "home.layout",
      value: { order: { flow: 1 }, hidden: "covered" } as unknown,
      updated_at: "2026-10-09T00:00:00Z",
    });
    renderApp("/");
    await flowCard();
    await coveredCard();
    await noCrash();
  });

  it("Customize Home lists Money flow and Covered until with their switches", async () => {
    const user = userEvent.setup();
    await seed();
    renderApp("/");
    await user.click(await homeReady());
    const sheet = await screen.findByRole("dialog", { name: "Customize Home" });
    expect(within(sheet).getByRole("switch", { name: /Money flow/ })).toBeChecked();
    expect(within(sheet).getByRole("switch", { name: /Covered until/ })).toBeChecked();
    await user.click(within(sheet).getByRole("switch", { name: /Covered until/ }));
    expect(within(sheet).getByRole("switch", { name: /Covered until/ })).not.toBeChecked();
  });
});
