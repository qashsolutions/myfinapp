import insightsConfig from "@stackd/rules/insights";
import { useEffect, useState } from "react";
import { firstWholeMonth, useCoverageStart } from "../../data/coverage.ts";
import { useDb } from "../../data/DbProvider.tsx";
import { counted, entriesBetween, ignoreClosed } from "../../data/db.ts";
import { addMonths, cashSeries, monthBounds, ratioBps, roundDiv } from "../../engine/bridge.ts";
import { useBudget } from "../budget/useBudget.ts";
import { useLookups } from "../entries/useEntries.ts";
import { spentOf } from "../money/kept.ts";
import { toRuleEntry } from "../money/ruleEntries.ts";
import { useMonthTotals } from "../money/useMonthTotals.ts";

/**
 * Overspending risk (owner, December 1, 2026: "are we forewarning proactively?"): what's spent
 * so far this month against what the plan allows by today (Budget's needs and wants planned,
 * else the average spent over the last 3 whole months the data covers), prorated by day.
 * Low under the first budget alert level (90%), Medium to the second (100%), High over it.
 */
const [WATCH_BPS, OVER_BPS] = (insightsConfig as { budget_alerts: { levels_bps: number[] } })
  .budget_alerts.levels_bps as [number, number];

export type PaceLevel = "low" | "medium" | "high";

export interface SpendingPace {
  level: PaceLevel;
  spentCents: number;
  /** What the plan or usual allows by today. */
  allowedCents: number;
  basis: "budget" | "usual";
}

export function useSpendingPace(today: string): SpendingPace | null | undefined {
  const { db } = useDb();
  const lookups = useLookups();
  const coverage = useCoverageStart();
  const month = useMonthTotals(today);
  const budget = useBudget(today, false);
  const [pace, setPace] = useState<SpendingPace | null | undefined>(undefined);
  useEffect(() => {
    if (
      !month.totals ||
      !month.bounds ||
      budget.budget === undefined ||
      // A budget whose summary is still being worked out is not "no budget": wait for it, or
      // the tile falls back to the usual month and can vanish (December 6, 2026; found when a
      // new Home card changed the render timing).
      (budget.budget !== null && !budget.summary) ||
      !lookups ||
      coverage === undefined
    )
      return;
    let alive = true;
    const totals = month.totals;
    const bounds = month.bounds;
    void (async () => {
      const day = Number(today.slice(8, 10));
      const days = Number(bounds.end.slice(8, 10));
      const planned = (budget.summary?.buckets ?? [])
        .filter((b) => b.bucket === "need" || b.bucket === "want")
        .reduce((sum, b) => sum + b.planned_cents, 0);
      let monthly = planned;
      let basis: SpendingPace["basis"] = "budget";
      if (monthly <= 0) {
        // No budget: the usual month, over the last 3 whole months the data covers.
        basis = "usual";
        const first = await firstWholeMonth(coverage);
        const start = await addMonths(bounds.start, -3);
        const from = first && first > start ? first : start;
        const lastEnd = (await monthBounds(await addMonths(bounds.start, -1))).end;
        if (!first || from > lastEnd) {
          if (alive) setPace(null);
          return;
        }
        const rows = counted(await entriesBetween(db, from, lastEnd));
        const series = await cashSeries(
          from,
          lastEnd,
          "month",
          rows.map((e) => toRuleEntry(e, lookups.categories)),
        );
        const saved = series.saved_cents ?? 0;
        const months = series.active_months;
        monthly = months > 0 ? await roundDiv(series.out_cents - saved, months) : 0;
      }
      if (monthly <= 0) {
        if (alive) setPace(null);
        return;
      }
      const allowed = await roundDiv(monthly * day, days);
      const spent = spentOf(totals);
      const bps = (await ratioBps(spent, allowed)) ?? 0;
      const level: PaceLevel = bps > OVER_BPS ? "high" : bps >= WATCH_BPS ? "medium" : "low";
      if (alive) setPace({ level, spentCents: spent, allowedCents: allowed, basis });
    })().catch(ignoreClosed);
    return () => {
      alive = false;
    };
  }, [db, today, month.totals, month.bounds, budget.budget, budget.summary, lookups, coverage]);
  return pace;
}
