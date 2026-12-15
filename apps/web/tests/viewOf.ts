import type { Category, Entry } from "../src/data/db.ts";
import { buildPeriodView, type PeriodView } from "../src/features/four/periodView.ts";
import { countsAsSaved } from "../src/features/money/ruleEntries.ts";

/**
 * A period view from a test's totals: the rule's figures filled in as `cashflow` writes them
 * (Out from the categories when not given; Saved from the saving categories; Kept = In − Out +
 * Saved), so tests state only what they are about.
 */
export function viewOf(
  t: {
    in_cents: number;
    out_cents?: number;
    by_category: Array<{ category_id: string | null; out_cents: number }>;
    start?: string;
    end?: string;
  },
  categories: ReadonlyMap<string, Category>,
  entries: readonly Entry[] | null = null,
): PeriodView {
  const out = t.out_cents ?? t.by_category.reduce((s, r) => s + r.out_cents, 0);
  const saved = t.by_category
    .filter((r) => countsAsSaved(r.category_id ? categories.get(r.category_id) : undefined))
    .reduce((s, r) => s + r.out_cents, 0);
  return buildPeriodView({
    totals: {
      start: t.start ?? "2026-01-01",
      end: t.end ?? "2026-12-31",
      in_cents: t.in_cents,
      out_cents: out,
      saved_cents: saved,
      kept_cents: t.in_cents - out + saved,
      by_category: t.by_category,
    },
    entries,
    categories,
  });
}
