import type { MonthTotals } from "../../engine/bridge.ts";

/**
 * Saved, not spent (owner decision, November 30, 2026; RULES_VERSION 0.55.0): Kept is In − Spent,
 * so money sent to invest or paid extra on a loan counts as kept. A total stored before 0.55.0
 * has no saved figures: it reads as Kept = Net with nothing saved.
 */
export type Kept = Pick<MonthTotals, "in_cents" | "out_cents" | "net_cents"> &
  Partial<Pick<MonthTotals, "saved_cents" | "spent_cents" | "kept_cents">>;

export const keptOf = (t: Kept): number => t.kept_cents ?? t.net_cents;
export const savedOf = (t: Kept): number => t.saved_cents ?? 0;
export const spentOf = (t: Kept): number => t.spent_cents ?? t.out_cents;
