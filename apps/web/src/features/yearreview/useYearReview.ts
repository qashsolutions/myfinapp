import { useEffect, useState } from "react";
import { ratioBps, roundDiv, type Series, type SeriesStep } from "../../engine/bridge.ts";
import { useLookups } from "../entries/useEntries.ts";
import { keptOf } from "../money/kept.ts";
import { useRangeTotals } from "../ranges/useSeries.ts";

export interface YearReview {
  year: string;
  series: Series;
  kept: number;
  /** Kept ÷ In in bps from the engine; null when nothing came in. */
  keptBps: number | null;
  /** The month that kept the most (In − Out), and its kept; null with no months. */
  best: { step: SeriesStep; kept: number } | null;
  /** The biggest spending category this year, and its share of spending in bps. */
  top: { categoryId: string | null; cents: number; shareBps: number | null } | null;
  /** The biggest want this year: the one change to try next year. */
  /** `monthly`: the year's spend on it ÷ the months with entries (round_div). */
  want: { categoryId: string; cents: number; monthly: number } | null;
}

/**
 * Your year (owner, December 5, 2026): this year so far (the YTD range's own totals), what was
 * kept and its share of what came in, the best month, where the money went, and the biggest want
 * as the one change to try next year. Every number is the engine's.
 */
export function useYearReview(today: string): YearReview | null {
  const view = useRangeTotals("YTD", today);
  const lookups = useLookups();
  const [out, setOut] = useState<YearReview | null>(null);
  const series = view.series;
  useEffect(() => {
    if (!series || !lookups || series.count === 0) {
      setOut(null);
      return;
    }
    let alive = true;
    void (async () => {
      const kept = keptOf(series);
      const keptBps = series.in_cents > 0 ? await ratioBps(kept, series.in_cents) : null;
      let best: YearReview["best"] = null;
      for (const step of series.steps) {
        if (step.count === 0) continue;
        const k = step.in_cents - step.out_cents;
        if (!best || k > best.kept) best = { step, kept: k };
      }
      const spending = series.by_category.filter(
        (r) => r.out_cents > 0 && lookups.categories.get(r.category_id ?? "")?.bucket !== "save",
      );
      const total = spending.reduce((s, r) => s + r.out_cents, 0);
      const first = spending[0];
      const top = first
        ? {
            categoryId: first.category_id,
            cents: first.out_cents,
            shareBps: total > 0 ? await ratioBps(first.out_cents, total) : null,
          }
        : null;
      const w = spending.find(
        (r) => r.category_id && lookups.categories.get(r.category_id)?.bucket === "want",
      );
      const months = series.steps.filter((s) => s.count > 0).length || 1;
      const monthly = w ? await roundDiv(w.out_cents, months) : 0;
      if (alive)
        setOut({
          year: today.slice(0, 4),
          series,
          kept,
          keptBps,
          best,
          top,
          want: w?.category_id ? { categoryId: w.category_id, cents: w.out_cents, monthly } : null,
        });
    })();
    return () => {
      alive = false;
    };
  }, [series, lookups, today]);
  return out;
}
