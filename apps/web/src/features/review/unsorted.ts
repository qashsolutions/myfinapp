import nextMoveConfig from "@stackd/rules/next_move";
import type { Entry } from "../../data/db.ts";
import { type MonthTotals, ratioBps } from "../../engine/bridge.ts";
import { needsSorting } from "./review.ts";

/** The line from config/next_move.yaml (never a number of our own): 10% unsorted, proposed. */
export const UNSORTED_LINE_BPS = (nextMoveConfig as { thresholds: { unsorted_share_bps: number } })
  .thresholds.unsorted_share_bps;

/**
 * This month's spending with no category (owner, December 2, 2026; invariant 132): how many rows
 * there are to sort, and what share of money out they are, in bps. One reading for Home's next
 * move and Money in & out's nudge.
 */
export async function unsortedOf(
  entries: Entry[],
  totals: MonthTotals,
): Promise<{ count: number; share_bps: number }> {
  const count = entries.filter(needsSorting).length;
  const out = totals.by_category.find((c) => c.category_id === null)?.out_cents ?? 0;
  const share = out > 0 && totals.out_cents > 0 ? await ratioBps(out, totals.out_cents) : 0;
  return { count, share_bps: share ?? 0 };
}
