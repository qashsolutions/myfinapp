import { type Account, type Category, countDay, type Entry } from "../../data/db.ts";
import type { MonthTotals, PaycheckRow } from "../../engine/bridge.ts";
import { compareText } from "../../lib/order.ts";
import { countsAsSaved } from "../money/ruleEntries.ts";

/**
 * The one calculation (owner, December 15, 2026; invariant 147): a period (a pay period, a month
 * of whole pay periods, or the person's own dates) → its money in → money out in four parts
 * (Fixed, Savings, Investing, Guilt-free) plus Not sorted → each part's categories → each
 * category's entries. Every child adds up to its parent to the cent; `reconcile` says where one
 * doesn't. Home's bars, Where it went's charts and tables, and the money flows all read this.
 * Every amount is the rule's own (`cashflow.period_totals`) or an entry's, only grouped.
 */
export type PartKey = "fixed" | "savings" | "investing" | "guilt" | "unsorted";

/** The parts in the order every screen lists them. */
const PART_ORDER: readonly PartKey[] = ["fixed", "savings", "investing", "guilt", "unsorted"];

const INVESTING = "cat-investing";
const DEBT_PAYOFF = "cat-debt-payoff";

/**
 * Which part a category's money is, the one reading every screen uses: Investing; the other
 * saving categories (Savings, Extra on loans, the person's own) Savings; needs and Debt payoff
 * Fixed; wants Guilt-free; anything else (no category, income, no bucket) Not sorted.
 */
export function partOfCategory(category: Category | undefined): PartKey {
  if (category?.id === INVESTING) return "investing";
  if (countsAsSaved(category)) return "savings";
  if (category?.bucket === "need" || category?.id === DEBT_PAYOFF) return "fixed";
  if (category?.bucket === "want") return "guilt";
  return "unsorted";
}

export interface CategoryLine {
  id: string | null;
  /** The rule's own figure for the category: money out less refunds into it (may be below 0). */
  cents: number;
  /** The same, added up again from the entries; null when the view was built without them. */
  entryCents: number | null;
  entryIds: string[];
}

export interface PartLine {
  id: PartKey;
  cents: number;
  categories: CategoryLine[];
}

export interface PeriodSlice {
  start: string;
  end: string;
  inCents: number;
  outCents: number;
}

export interface PeriodView {
  start: string;
  end: string;
  /** Money in, as the rule counts it. */
  inCents: number;
  /** The pay and income assigned to the period: In less money in still to sort. The base. */
  incomeCents: number;
  /** Money in with no category that isn't pay: asked about in Check, never a share's base. */
  unsortedInCents: number;
  unsortedInIds: string[];
  outCents: number;
  /** In − Out: what's left, below 0 when more went out. */
  leftCents: number;
  /** Saved (Savings and Investing, part of Out) and Kept = Left + Saved, the rule's own. */
  savedCents: number;
  keptCents: number;
  /** Refunds beyond a category's own spending: they pay like money in in the flows. */
  refundCents: number;
  /** Moves into the person's own savings accounts: transfers, never in Out; shown on their own. */
  movedToSavingsCents: number;
  /** New money into jars in these dates: a split of Kept, never a part. */
  jarCents: number;
  parts: PartLine[];
  /** A month of pay periods: each one's totals (`reconcile` checks they add up); else null. */
  periods: PeriodSlice[] | null;
}

export interface PeriodInput {
  totals: Pick<
    MonthTotals,
    "start" | "end" | "in_cents" | "out_cents" | "saved_cents" | "kept_cents" | "by_category"
  >;
  /** The counted entries the totals were built from; null when only the totals are known. */
  entries: readonly Entry[] | null;
  categories: ReadonlyMap<string, Category>;
  accounts?: ReadonlyMap<string, Account>;
  /** The main paycheck's deposits: money in matching one is pay, never "to sort". */
  payRows?: readonly PaycheckRow[];
  jarCents?: number;
  periods?: PeriodSlice[] | null;
}

/** Pay: moved into a period by the person, or one of the paycheck run's deposits. */
function isPay(e: Entry, payRows: readonly PaycheckRow[]): boolean {
  if (e.count_on || e.count_month) return true;
  return payRows.some((r) => r.date === e.date && r.amount_cents === e.amount_cents);
}

/** Money in with no category on a bank account (not a card) that isn't pay. */
function isUnsortedIn(
  e: Entry,
  accounts: ReadonlyMap<string, Account> | undefined,
  payRows: readonly PaycheckRow[] = [],
): boolean {
  return (
    e.direction === "in" &&
    !e.is_transfer &&
    !e.not_counted &&
    !e.category_id &&
    accounts?.get(e.account_id)?.type !== "credit_card" &&
    !isPay(e, payRows)
  );
}

export function buildPeriodView(input: PeriodInput): PeriodView {
  const { totals, entries, categories, accounts } = input;
  const payRows = input.payRows ?? [];
  const inSpan = (entries ?? []).filter(
    (e) => !e.not_counted && countDay(e) >= totals.start && countDay(e) <= totals.end,
  );
  // Each category's entries, signed as the rule signs them: out adds, a refund (money in with a
  // spending category) takes away; transfers and income are never spending.
  const byEntries = new Map<string | null, { cents: number; ids: string[] }>();
  let movedToSavings = 0;
  let unsortedIn = 0;
  const unsortedInIds: string[] = [];
  for (const e of inSpan) {
    if (e.is_transfer) {
      if (e.direction === "in" && accounts?.get(e.account_id)?.type === "savings")
        movedToSavings += e.amount_cents;
      continue;
    }
    const kind = e.category_id ? (categories.get(e.category_id)?.kind ?? null) : null;
    if (e.direction === "in" && kind !== "expense") {
      if (isUnsortedIn(e, accounts, payRows)) {
        unsortedIn += e.amount_cents;
        unsortedInIds.push(e.id);
      }
      continue;
    }
    const row = byEntries.get(e.category_id) ?? { cents: 0, ids: [] };
    row.cents += e.direction === "out" ? e.amount_cents : -e.amount_cents;
    row.ids.push(e.id);
    byEntries.set(e.category_id, row);
  }
  const parts = new Map<PartKey, PartLine>(
    PART_ORDER.map((id) => [id, { id, cents: 0, categories: [] }]),
  );
  for (const r of totals.by_category) {
    const id = partOfCategory(r.category_id ? categories.get(r.category_id) : undefined);
    const part = parts.get(id) as PartLine;
    const fromEntries = byEntries.get(r.category_id);
    part.cents += r.out_cents;
    part.categories.push({
      id: r.category_id,
      cents: r.out_cents,
      entryCents: entries ? (fromEntries?.cents ?? 0) : null,
      entryIds: fromEntries?.ids ?? [],
    });
  }
  // A category with entries the totals left out still shows, so the check can name it.
  if (entries)
    for (const [id, row] of byEntries) {
      if (totals.by_category.some((r) => r.category_id === id)) continue;
      const part = parts.get(partOfCategory(id ? categories.get(id) : undefined)) as PartLine;
      part.categories.push({ id, cents: 0, entryCents: row.cents, entryIds: row.ids });
    }
  for (const p of parts.values())
    p.categories.sort((a, b) => b.cents - a.cents || compareText(a.id ?? "", b.id ?? ""));
  const refundCents = -totals.by_category
    .filter((r) => r.out_cents < 0)
    .reduce((s, r) => s + r.out_cents, 0);
  return {
    start: totals.start,
    end: totals.end,
    inCents: totals.in_cents,
    incomeCents: totals.in_cents - unsortedIn,
    unsortedInCents: unsortedIn,
    unsortedInIds,
    outCents: totals.out_cents,
    leftCents: totals.in_cents - totals.out_cents,
    savedCents: totals.saved_cents,
    keptCents: totals.kept_cents,
    refundCents,
    movedToSavingsCents: movedToSavings,
    jarCents: input.jarCents ?? 0,
    parts: PART_ORDER.map((id) => parts.get(id) as PartLine),
    periods: input.periods ?? null,
  };
}

/** One part's line. */
export function partOf(view: PeriodView, id: PartKey): PartLine {
  return view.parts.find((p) => p.id === id) as PartLine;
}

/** Every category line, each with its part, biggest first. */
export function categoryLines(view: PeriodView): Array<CategoryLine & { part: PartKey }> {
  return view.parts
    .flatMap((p) => p.categories.map((c) => ({ ...c, part: p.id })))
    .sort((a, b) => b.cents - a.cents || compareText(a.id ?? "", b.id ?? ""));
}

export interface Mismatch {
  /** What should add up, in words: "Out = parts + Not sorted", "Fixed = its categories", … */
  what: string;
  parent: number;
  children: number;
}

/**
 * Every parent whose children don't add up to the cent (invariant 147). Empty when the view is
 * whole. Pure, so tests and audits can run it on any view.
 */
export function reconcile(view: PeriodView): Mismatch[] {
  const out: Mismatch[] = [];
  const check = (what: string, parent: number, children: number) => {
    if (parent !== children) out.push({ what, parent, children });
  };
  check("In = income + money in to sort", view.inCents, view.incomeCents + view.unsortedInCents);
  check("In = Out + Left", view.inCents, view.outCents + view.leftCents);
  check("Kept = Left + Saved", view.keptCents, view.leftCents + view.savedCents);
  const part = (id: PartKey) => partOf(view, id).cents;
  check("Saved = Savings + Investing", view.savedCents, part("savings") + part("investing"));
  check(
    "Out = four parts + Not sorted",
    view.outCents,
    view.parts.reduce((s, p) => s + p.cents, 0),
  );
  for (const p of view.parts) {
    check(
      `${p.id} = its categories`,
      p.cents,
      p.categories.reduce((s, c) => s + c.cents, 0),
    );
    for (const c of p.categories)
      if (c.entryCents !== null) check(`${c.id ?? "none"} = its entries`, c.cents, c.entryCents);
  }
  if (view.periods && view.periods.length > 0) {
    check(
      "month In = its pay periods",
      view.inCents,
      view.periods.reduce((s, p) => s + p.inCents, 0),
    );
    check(
      "month Out = its pay periods",
      view.outCents,
      view.periods.reduce((s, p) => s + p.outCents, 0),
    );
  }
  return out;
}
