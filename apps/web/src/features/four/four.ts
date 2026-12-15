import type { Account, Category, Entry } from "../../data/db.ts";
import type { MonthTotals } from "../../engine/bridge.ts";
import { countsAsSaved } from "../money/ruleEntries.ts";

/**
 * Your four (owner decision, December 14, 2026): each month's money out in four parts, as a share
 * of take-home, against the person's own ranges. Fixed = the needs categories plus Debt payoff;
 * Savings = savings moves (save-bucket categories other than Investing, and transfers into the
 * person's own savings accounts) or the month's jar deposits, whichever is more, so money moved
 * once is counted once; Investing = the Investing category; Guilt-free = the wants categories.
 * Every amount is a month total's own figure or an entry's, only grouped.
 */
export type PartId = "fixed" | "savings" | "investing" | "guilt";

export const PARTS: ReadonlyArray<{ id: PartId; label: string }> = [
  { id: "fixed", label: "Fixed" },
  { id: "savings", label: "Savings" },
  { id: "investing", label: "Investing" },
  { id: "guilt", label: "Guilt-free" },
];

/** A range in basis points; low equal to high is one number. */
export interface Range {
  low: number;
  high: number;
}
export type Targets = Record<PartId, Range>;

export const TARGETS_KEY = "four.targets";

/** Starting ranges (owner, December 14, 2026); the person changes them under Adjust. */
export const DEFAULT_TARGETS: Targets = {
  fixed: { low: 5000, high: 6000 },
  savings: { low: 500, high: 500 },
  investing: { low: 1500, high: 1500 },
  guilt: { low: 2000, high: 3000 },
};

const INVESTING = "cat-investing";
const DEBT_PAYOFF = "cat-debt-payoff";

/** A stored value made whole: anything missing or out of shape falls back to the default. */
export function readTargets(raw: unknown): Targets {
  const out = { ...DEFAULT_TARGETS };
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const { id } of PARTS) {
    const r = (raw as Record<string, unknown>)[id] as Partial<Range> | undefined;
    if (
      r &&
      Number.isInteger(r.low) &&
      Number.isInteger(r.high) &&
      (r.low as number) >= 0 &&
      (r.low as number) <= (r.high as number) &&
      (r.high as number) <= 10000
    )
      out[id] = { low: r.low as number, high: r.high as number };
  }
  return out;
}

/** "55" or "50–60" from whole-percent boxes; null with the reason when it can't be a range. */
export function rangeFromText(
  low: string,
  high: string,
): { range: Range } | { error: "number" | "order" } {
  const whole = (t: string) => (/^\d{1,3}$/.test(t.trim()) ? Number(t.trim()) : Number.NaN);
  const lo = whole(low);
  const hi = high.trim() === "" ? lo : whole(high);
  if (Number.isNaN(lo) || Number.isNaN(hi) || lo > 100 || hi > 100) return { error: "number" };
  if (lo > hi) return { error: "order" };
  return { range: { low: lo * 100, high: hi * 100 } };
}

export function rangeText(r: Range): string {
  const lo = Math.round(r.low / 100);
  const hi = Math.round(r.high / 100);
  return lo === hi ? `${lo}%` : `${lo}–${hi}%`;
}

export interface PartCents {
  fixed: number;
  savings: number;
  investing: number;
  guilt: number;
  /** Spending with no category or one outside the buckets: shown apart, never guessed. */
  unsorted: number;
}

/**
 * The four parts of a month. `entries` are the month's counted entries through today, for the
 * transfers into savings accounts; `jarCents` is the month's new money into jars.
 */
/**
 * Which of the four a category's spending is (one reading, for the bars and Where it went):
 * Investing; saved elsewhere ("moves", Savings); needs and Debt payoff Fixed; wants Guilt-free;
 * anything else not sorted.
 */
export function partOfCategory(
  category: Category | undefined,
): "fixed" | "guilt" | "investing" | "moves" | "unsorted" {
  if (category?.id === INVESTING) return "investing";
  if (countsAsSaved(category)) return "moves";
  if (category?.bucket === "need" || category?.id === DEBT_PAYOFF) return "fixed";
  if (category?.bucket === "want") return "guilt";
  return "unsorted";
}

export function partsOf(
  totals: Pick<MonthTotals, "by_category">,
  categories: Map<string, Category>,
  entries: readonly Entry[],
  accounts: ReadonlyMap<string, Account>,
  jarCents: number,
): PartCents {
  const parts: PartCents = { fixed: 0, savings: 0, investing: 0, guilt: 0, unsorted: 0 };
  let moves = 0;
  for (const row of totals.by_category) {
    const cents = Math.max(0, row.out_cents);
    const category = row.category_id ? categories.get(row.category_id) : undefined;
    const part = partOfCategory(category);
    if (part === "moves") moves += cents;
    else parts[part] += cents;
  }
  for (const e of entries) {
    if (e.is_transfer && e.direction === "in" && accounts.get(e.account_id)?.type === "savings")
      moves += e.amount_cents;
  }
  parts.savings = Math.max(moves, Math.max(0, jarCents));
  return parts;
}

/** A part's colour, in `wordTone`'s words: green, amber, red, or none. */
export type PartTone = "good" | "warn" | "bad" | "plain";

/**
 * The owner's colours for your four (December 15, 2026), from the person's own ranges: Fixed
 * below its range green, inside it (both ends counted) amber, above it red; Savings and Investing
 * below their low amber, at or above it green; Guilt-free red only when the money left for fun
 * (`leftCents`: take-home less all four and what isn't sorted) is below $0. No share, no colour.
 */
export function partTone(
  id: PartId,
  shareBps: number | null,
  range: Range,
  leftCents: number | null,
): PartTone {
  if (id === "guilt") return leftCents !== null && leftCents < 0 ? "bad" : "plain";
  if (shareBps === null) return "plain";
  if (id === "fixed")
    return shareBps < range.low ? "good" : shareBps <= range.high ? "warn" : "bad";
  return shareBps < range.low ? "warn" : "good";
}
