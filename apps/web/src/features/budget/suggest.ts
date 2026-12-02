import insightsConfig from "@stackd/rules/insights";
import { useLiveQuery } from "dexie-react-hooks";
import { useEffect, useState } from "react";
import { coverageStart, covers } from "../../data/coverage.ts";
import { useDb } from "../../data/DbProvider.tsx";
import { counted, countedBetween, ignoreClosed, type PaySettings } from "../../data/db.ts";
import {
  addMonths,
  type BudgetSuggestion,
  budgetSuggest,
  monthBounds,
  periodTotals,
  roundDiv,
} from "../../engine/bridge.ts";
import { useLookups } from "../entries/useEntries.ts";
import { toRuleEntry } from "../money/ruleEntries.ts";

/** plans for the suggestion (config/insights.yaml `suggest_budget`), never numbers of our own. */
const CONFIG = (
  insightsConfig as {
    suggest_budget: { months: number; trim_max_bps: number; step_cents: number; max_trims: number };
  }
).suggest_budget;

export interface SuggestedBudget {
  /** The whole months it was built from, oldest first (YYYY-MM-DD, each the 1st). */
  months: string[];
  takeHomeCents: number;
  /** Where take-home came from: the pay the person set, or the average that came in. */
  payFrom: "pay" | "in";
  result: BudgetSuggestion;
  /** Unsorted spending a month, left out of the plan until it is sorted. */
  unsortedCents: number;
}

/**
 * A budget suggested from the person's own spending (owner, December 2, 2026; invariant 130):
 * the last `months` whole months the data covers (invariant 51), each expense category's
 * spending through `budget.suggest`. null when no whole month is covered yet, or nothing came in
 * and no pay is set; undefined while reading.
 */
export function useSuggestedBudget(monthStart: string | null): SuggestedBudget | null | undefined {
  const { db } = useDb();
  const lookups = useLookups();
  const stamp = useLiveQuery(() => db.entries.count(), [db]);
  const pay = useLiveQuery(
    async () => ((await db.settings.get("pay"))?.value as PaySettings | undefined) ?? null,
    [db],
  );
  const [found, setFound] = useState<SuggestedBudget | null | undefined>(undefined);

  useEffect(() => {
    if (!monthStart || !lookups || stamp === undefined || pay === undefined) return;
    let alive = true;
    void (async () => {
      const coverage = await coverageStart(db);
      const months: string[] = [];
      for (let k = 1; k <= CONFIG.months; k++) {
        const start = await addMonths(monthStart, -k);
        if (!covers(coverage, start)) break;
        months.unshift(start);
      }
      if (months.length === 0) {
        if (alive) setFound(null);
        return;
      }
      const totals = [];
      for (const start of months) {
        const b = await monthBounds(start);
        const rows = counted(await countedBetween(db, b.start, b.end)).map((e) =>
          toRuleEntry(e, lookups.categories),
        );
        totals.push(await periodTotals(b.start, b.end, rows));
      }
      const spend = new Map<string, number[]>();
      let unsorted = 0;
      totals.forEach((t, i) => {
        for (const c of t.by_category) {
          if (c.category_id === null) {
            unsorted += c.out_cents;
            continue;
          }
          const cat = lookups.categories.get(c.category_id);
          if (!cat || cat.kind !== "expense" || !cat.bucket) continue;
          const row = spend.get(c.category_id) ?? new Array<number>(months.length).fill(0);
          row[i] = Math.max(0, c.out_cents);
          spend.set(c.category_id, row);
        }
      });
      const categories = [...lookups.categories.values()]
        .filter((c) => c.kind === "expense" && c.bucket && spend.has(c.id))
        .sort((a, b) => a.sort - b.sort)
        .map((c) => ({
          category_id: c.id,
          bucket: c.bucket as "need" | "want" | "save",
          months_cents: spend.get(c.id) as number[],
        }));
      const own = pay && pay.monthly_cents > 0 ? pay.monthly_cents : null;
      const takeHome =
        own ??
        (await roundDiv(
          totals.reduce((a, t) => a + t.in_cents, 0),
          totals.length,
        ));
      if (takeHome <= 0) {
        if (alive) setFound(null);
        return;
      }
      const result = await budgetSuggest(categories, takeHome, {
        trim_max_bps: CONFIG.trim_max_bps,
        step_cents: CONFIG.step_cents,
        max_trims: CONFIG.max_trims,
      });
      if (!alive) return;
      setFound({
        months,
        takeHomeCents: takeHome,
        payFrom: own ? "pay" : "in",
        result,
        unsortedCents: Math.max(0, await roundDiv(unsorted, months.length)),
      });
    })().catch(ignoreClosed);
    return () => {
      alive = false;
    };
  }, [db, lookups, stamp, pay, monthStart]);

  return found;
}
