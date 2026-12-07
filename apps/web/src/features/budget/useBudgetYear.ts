import { useLiveQuery } from "dexie-react-hooks";
import { useEffect, useState } from "react";
import { useDb } from "../../data/DbProvider.tsx";
import { type Bucket, counted, entriesBetween, ignoreClosed } from "../../data/db.ts";
import { type BudgetSummary, budgetSummary, monthBounds } from "../../engine/bridge.ts";
import { compareText } from "../../lib/order.ts";
import { useLookups } from "../entries/useEntries.ts";

export interface YearMonth {
  /** The month's first day. */
  start: string;
  /** Null when the month had no budget. */
  summary: BudgetSummary | null;
  /** Needs + wants: what the plan meant to spend, and what was spent. */
  planned_cents: number;
  spent_cents: number;
}

export interface YearLine {
  key: string;
  bucket: Bucket | null;
  category_id: string | null;
  planned_cents: number;
  spent_cents: number;
  /** Each budgeted month's plan and spending for this line, oldest first. */
  months: Array<{ start: string; planned_cents: number; spent_cents: number }>;
}

export interface BudgetYearView {
  year: number;
  months: YearMonth[];
  budgeted: number;
  planned_cents: number;
  spent_cents: number;
  saved_cents: number;
  save_planned_cents: number;
  buckets: YearLine[];
  /** By category when every budgeted month this year is zero-based; else null. */
  categories: YearLine[] | null;
  /** The earliest year with a budget, for Earlier. */
  first_year: number;
}

const SPEND: ReadonlySet<Bucket> = new Set(["need", "want"]);

/**
 * The year so far (December 7, 2026, after Monarch's Year view): every month with a budget from
 * January through this month, each through `budget.summary` as the Month view reads it (the
 * month still going up to today), added up per bucket and, when every month is zero-based, per
 * category. Months without a budget are shown empty and count for nothing.
 */
export function useBudgetYear(year: number, today: string): BudgetYearView | null {
  const { db } = useDb();
  const lookups = useLookups();
  const thisMonth = today.slice(0, 7);
  const budgets = useLiveQuery(async () => {
    const rows = await db.budgets
      .where("month")
      .between(`${year}-01`, `${year}-12`, true, true)
      .toArray();
    const shown = rows.filter((b) => compareText(b.month, thisMonth) <= 0);
    const lines = await db.budget_lines
      .where("budget_id")
      .anyOf(shown.map((b) => b.id))
      .toArray();
    const first = (await db.budgets.orderBy("month").first())?.month ?? null;
    return { budgets: shown, lines, first };
  }, [db, year, thisMonth]);
  const entries = useLiveQuery(
    () => entriesBetween(db, `${year}-01-01`, `${year}-12-31`),
    [db, year],
  );
  const [view, setView] = useState<BudgetYearView | null>(null);
  useEffect(() => {
    if (!budgets || !entries || !lookups) return;
    let alive = true;
    void (async () => {
      const bucketOf = (id: string | null) =>
        id ? (lookups.categories.get(id)?.bucket ?? null) : null;
      const ruleEntries = counted(entries).map((e) => ({
        date: e.date,
        amount_cents: e.amount_cents,
        direction: e.direction,
        is_transfer: e.is_transfer,
        category_id: e.category_id,
        bucket: bucketOf(e.category_id),
      }));
      const months: YearMonth[] = [];
      const lastMonth = year < Number(today.slice(0, 4)) ? 12 : Number(today.slice(5, 7));
      for (let m = 1; m <= lastMonth; m += 1) {
        const key = `${year}-${String(m).padStart(2, "0")}`;
        const start = `${key}-01`;
        const budget = budgets.budgets.find((b) => b.month === key);
        if (!budget) {
          months.push({ start, summary: null, planned_cents: 0, spent_cents: 0 });
          continue;
        }
        const asOf = key === thisMonth ? today : (await monthBounds(start)).end;
        const summary = await budgetSummary(
          asOf,
          budget.method,
          budget.take_home_cents,
          budgets.lines
            .filter((l) => l.budget_id === budget.id)
            .map((l) => ({
              category_id: l.category_id,
              bucket: bucketOf(l.category_id),
              planned_cents: l.planned_cents,
            })),
          ruleEntries,
          budget.method === "50_30_20" ? (budget.split_bps ?? null) : null,
        );
        const spend = summary.buckets.filter((b) => SPEND.has(b.bucket));
        months.push({
          start,
          summary,
          planned_cents: spend.reduce((s, b) => s + b.planned_cents, 0),
          spent_cents: spend.reduce((s, b) => s + b.spent_cents, 0),
        });
      }
      const budgeted = months.filter((m) => m.summary);
      const bucketLines: YearLine[] = (["need", "want", "save"] as Bucket[]).map((bucket) => {
        const per = budgeted.map((m) => {
          const b = m.summary?.buckets.find((x) => x.bucket === bucket);
          return {
            start: m.start,
            planned_cents: b?.planned_cents ?? 0,
            spent_cents: b?.spent_cents ?? 0,
          };
        });
        return {
          key: `bucket:${bucket}`,
          bucket,
          category_id: null,
          planned_cents: per.reduce((s, x) => s + x.planned_cents, 0),
          spent_cents: per.reduce((s, x) => s + x.spent_cents, 0),
          months: per,
        };
      });
      let categoryLines: YearLine[] | null = null;
      if (budgeted.length && budgeted.every((m) => m.summary?.method === "zero_based")) {
        const ids = new Set<string>();
        for (const m of budgeted)
          for (const c of m.summary?.categories ?? []) ids.add(c.category_id);
        categoryLines = [...ids]
          .map((id) => {
            const per = budgeted.map((m) => {
              const c = m.summary?.categories.find((x) => x.category_id === id);
              return {
                start: m.start,
                planned_cents: c?.planned_cents ?? 0,
                spent_cents: c?.spent_cents ?? 0,
              };
            });
            return {
              key: id,
              bucket: bucketOf(id),
              category_id: id,
              planned_cents: per.reduce((s, x) => s + x.planned_cents, 0),
              spent_cents: per.reduce((s, x) => s + x.spent_cents, 0),
              months: per,
            };
          })
          .filter((l) => l.planned_cents !== 0 || l.spent_cents !== 0)
          .sort((a, b) => b.spent_cents - a.spent_cents || compareText(a.key, b.key));
      }
      const save = bucketLines.find((l) => l.bucket === "save");
      if (alive)
        setView({
          year,
          months,
          budgeted: budgeted.length,
          planned_cents: budgeted.reduce((s, m) => s + m.planned_cents, 0),
          spent_cents: budgeted.reduce((s, m) => s + m.spent_cents, 0),
          saved_cents: save?.spent_cents ?? 0,
          save_planned_cents: save?.planned_cents ?? 0,
          buckets: bucketLines,
          categories: categoryLines,
          first_year: budgets.first ? Number(budgets.first.slice(0, 4)) : year,
        });
    })().catch(ignoreClosed);
    return () => {
      alive = false;
    };
  }, [budgets, entries, lookups, year, today, thisMonth]);
  return view?.year === year ? view : null;
}
