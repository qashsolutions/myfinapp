import { type Account, type Category, countDay, type Entry } from "../../data/db.ts";
import {
  type FourEntry,
  type FourMismatch,
  type FourTone,
  fourReconcile,
  fourView,
  type MonthTotals,
  type PaycheckRow,
} from "../../engine/bridge.ts";
import { compareText } from "../../lib/order.ts";
import { countedAs, countsAsSaved } from "../money/ruleEntries.ts";
import { DEFAULT_TARGETS, type Targets } from "./four.ts";

/**
 * The one calculation (owner, December 15, 2026; invariant 147): a period (a pay period, a month
 * of whole pay periods, or the person's own dates) → its money in → money out in four parts
 * (Fixed, Savings, Investing, Guilt-free) plus Not sorted → each part's categories → each
 * category's entries. Every child adds up to its parent to the cent; `reconcile` says where one
 * doesn't. Home's bars, Where it went's charts and tables, and the money flows all read this.
 * The arithmetic, shares and colours are the rule's own (`four.view`, G.29); this file only
 * gathers its inputs and renames its answer.
 */
export type PartKey = "fixed" | "savings" | "investing" | "guilt" | "unsorted";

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
  /** The part ÷ the period's income in bps; null with no income. */
  shareBps: number | null;
  /** The same as the person reads it, in tenths of a percent, kept on its side of a boundary. */
  shareTenths: number | null;
  /** Its colour by the person's own range. */
  tone: FourTone;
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
  /** Left for fun: income less all five parts; null without income. */
  funLeftCents: number | null;
  parts: PartLine[];
  /** A month of pay periods: each one's totals (`reconcile` checks they add up); else null. */
  periods: PeriodSlice[] | null;
  /** The rule's own check of this view, as built. */
  mismatches: Mismatch[];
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
  /** The person's ranges for the shares' colours; ours until they set their own. */
  targets?: Targets;
}

function fourEntry(
  raw: Entry,
  categories: ReadonlyMap<string, Category>,
  accounts: ReadonlyMap<string, Account> | undefined,
): FourEntry {
  const e = countedAs(raw);
  return {
    id: raw.id,
    date: raw.date,
    ...(raw.count_on || raw.count_month ? { count_date: countDay(raw) } : {}),
    amount_cents: e.amount_cents,
    direction: e.direction,
    is_transfer: e.is_transfer,
    category_id: e.category_id,
    category_kind: e.category_id ? (categories.get(e.category_id)?.kind ?? null) : null,
    account_type: accounts?.get(raw.account_id)?.type ?? null,
  };
}

/** Builds the view through the engine's `four.view`; throws `EngineError` on bad input. */
export function buildPeriodView(input: PeriodInput): PeriodView {
  const { totals, entries, categories, accounts } = input;
  const r = fourView({
    start: totals.start,
    end: totals.end,
    totals: {
      in_cents: totals.in_cents,
      out_cents: totals.out_cents,
      saved_cents: totals.saved_cents,
      kept_cents: totals.kept_cents,
      by_category: totals.by_category,
    },
    categories: [...categories.values()].map((c) => ({ id: c.id, part: partOfCategory(c) })),
    targets: input.targets ?? DEFAULT_TARGETS,
    entries: entries
      ? entries.filter((e) => !e.not_counted).map((e) => fourEntry(e, categories, accounts))
      : null,
    pay_rows: (input.payRows ?? []).map((p) => ({ date: p.date, amount_cents: p.amount_cents })),
    jar_cents: input.jarCents ?? 0,
    periods: input.periods
      ? input.periods.map((p) => ({
          start: p.start,
          end: p.end,
          in_cents: p.inCents,
          out_cents: p.outCents,
        }))
      : null,
  });
  return {
    start: r.start,
    end: r.end,
    inCents: r.in_cents,
    incomeCents: r.income_cents,
    unsortedInCents: r.unsorted_in_cents,
    unsortedInIds: r.unsorted_in_ids,
    outCents: r.out_cents,
    leftCents: r.left_cents,
    savedCents: r.saved_cents,
    keptCents: r.kept_cents,
    refundCents: r.refund_cents,
    movedToSavingsCents: r.moved_to_savings_cents,
    jarCents: r.jar_cents,
    funLeftCents: r.fun_left_cents,
    parts: r.parts.map((p) => ({
      id: p.id,
      cents: p.cents,
      shareBps: p.share_bps,
      shareTenths: p.share_tenths,
      tone: p.tone,
      categories: p.categories.map((c) => ({
        id: c.id,
        cents: c.cents,
        entryCents: c.entry_cents,
        entryIds: c.entry_ids,
      })),
    })),
    periods: r.periods
      ? r.periods.map((p) => ({
          start: p.start,
          end: p.end,
          inCents: p.in_cents,
          outCents: p.out_cents,
        }))
      : null,
    mismatches: r.mismatches,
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

/** What should add up, in words ("Out = four parts + Not sorted", …), and both sides. */
export type Mismatch = FourMismatch;

/**
 * Every parent whose children don't add up to the cent (invariant 147), by the rule's own
 * `four.reconcile`. Empty when the view is whole; any view, so tests and audits can check one.
 */
export function reconcile(view: PeriodView): Mismatch[] {
  return fourReconcile({
    in_cents: view.inCents,
    income_cents: view.incomeCents,
    unsorted_in_cents: view.unsortedInCents,
    out_cents: view.outCents,
    left_cents: view.leftCents,
    saved_cents: view.savedCents,
    kept_cents: view.keptCents,
    parts: view.parts.map((p) => ({
      id: p.id,
      cents: p.cents,
      categories: p.categories.map((c) => ({
        id: c.id,
        cents: c.cents,
        entry_cents: c.entryCents,
      })),
    })),
    periods: view.periods
      ? view.periods.map((p) => ({ in_cents: p.inCents, out_cents: p.outCents }))
      : null,
  });
}
