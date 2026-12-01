import { useEffect, useState } from "react";
import { ignoreClosed } from "../../data/db.ts";
import { addMonths, monthBounds } from "../../engine/bridge.ts";
import { todayIso } from "../../lib/format.ts";
import { useLookups } from "../entries/useEntries.ts";
import { useMonthTotals } from "../money/useMonthTotals.ts";

/**
 * The person's biggest spending categories last whole month, most first, for Move money to a
 * debt's "From" suggestions: needs and wants only (never saving or debt payments), money out.
 */
export function useTopSpending(): string[] {
  const lookups = useLookups();
  const [lastEnd, setLastEnd] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    void (async () => {
      const b = await monthBounds(await addMonths((await monthBounds(todayIso())).start, -1));
      if (alive) setLastEnd(b.end);
    })().catch(ignoreClosed);
    return () => {
      alive = false;
    };
  }, []);
  const month = useMonthTotals(lastEnd ?? todayIso());
  if (!lastEnd || !month.totals || !lookups) return [];
  return month.totals.by_category
    .filter((c) => {
      const cat = c.category_id ? lookups.categories.get(c.category_id) : undefined;
      return cat && (cat.bucket === "need" || cat.bucket === "want") && c.out_cents > 0;
    })
    .map((c) => c.category_id as string);
}
