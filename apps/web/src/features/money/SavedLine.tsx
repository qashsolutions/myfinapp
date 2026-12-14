import { formatCents } from "../../lib/format.ts";
import { type Kept, keptOf, savedOf } from "./kept.ts";

/**
 * "$700 saved · $500 left" under Kept, only in a month with saving (owner decision, November 30,
 * 2026). Left is what stayed after saving too; below zero, saving used more than the month kept.
 */
export function SavedLine({ totals, className }: { totals: Kept; className?: string }) {
  const saved = savedOf(totals);
  if (saved <= 0) return null;
  const left = keptOf(totals) - saved;
  // Over already counts what was saved (Kept = In − Spent): a second, bigger "over" double-counted
  // it (December 14, 2026), so an over month names only the saving.
  if (left < 0 && keptOf(totals) < 0)
    return (
      <p className={className ?? "compare"}>{formatCents(saved)} saved isn't counted as spent.</p>
    );
  return (
    <p className={className ?? "compare"}>
      {formatCents(saved)} saved ·{" "}
      {left < 0 ? `${formatCents(-left)} over` : `${formatCents(left)} left`}
    </p>
  );
}
