import { useLiveQuery } from "dexie-react-hooks";
import { useEffect, useState } from "react";
import { useDb } from "../../data/DbProvider.tsx";
import {
  type Category,
  counted,
  countedBetween,
  ignoreClosed,
  type StackdDb,
} from "../../data/db.ts";
import { addMonths, budgetRollover, monthBounds, monthTotals } from "../../engine/bridge.ts";
import { compareText } from "../../lib/order.ts";
import { useLookups } from "../entries/useEntries.ts";
import { toRuleEntry } from "../money/ruleEntries.ts";

/**
 * Budget rollover (owner, December 5, 2026; Monarch's idea, made ours): a zero-based line can
 * carry what's left of a month into the next, from the month the person turned it on. The
 * choices live in `settings` `budget.rollover` ({category id: first month}), synced like other
 * settings; the carry is `budget.rollover` over each month's plan and spending.
 */
export const ROLLOVER_SETTING = "budget.rollover";
/** "Not now" on the carry-over offer, per month. */
export const ROLLOVER_OFFER_HIDDEN = "budget.rollover_offer_hidden";

export function readRollover(value: unknown): Record<string, string> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(value))
    if (typeof v === "string" && /^\d{4}-\d{2}$/.test(v)) out[k] = v;
  return out;
}

export async function setRollover(
  db: StackdDb,
  categoryId: string,
  fromMonth: string | null,
): Promise<void> {
  const current = readRollover((await db.settings.get(ROLLOVER_SETTING))?.value);
  if (fromMonth) current[categoryId] = fromMonth;
  else delete current[categoryId];
  await db.settings.put({
    key: ROLLOVER_SETTING,
    value: current,
    updated_at: new Date().toISOString(),
  });
}

async function plannedIn(db: StackdDb, month: string): Promise<Map<string, number>> {
  const budget = await db.budgets.where("month").equals(month).first();
  if (!budget) return new Map();
  const lines = await db.budget_lines.where("budget_id").equals(budget.id).toArray();
  return new Map(lines.map((l) => [l.category_id, l.planned_cents]));
}

async function spentIn(
  db: StackdDb,
  month: string,
  categories: Map<string, Category>,
): Promise<Map<string, number>> {
  const b = await monthBounds(`${month}-01`);
  const rows = counted(await countedBetween(db, b.start, b.end)).map((e) =>
    toRuleEntry(e, categories),
  );
  const totals = await monthTotals(b.start, rows);
  return new Map(totals.by_category.map((c) => [c.category_id ?? "", c.out_cents]));
}

/** Each month from `first` through `last` inclusive, as YYYY-MM. */
async function monthsBetween(first: string, last: string): Promise<string[]> {
  const out: string[] = [];
  let m = first;
  while (compareText(m, last) <= 0 && out.length < 600) {
    out.push(m);
    m = (await addMonths(`${m}-01`, 1)).slice(0, 7);
  }
  return out;
}

/**
 * What each rolling line carries into `month`: `budget.rollover` over every month from the one
 * it was turned on, with that month's plan (0 with no budget that month) and its spending.
 */
export async function rolloverCarry(
  db: StackdDb,
  month: string,
  categories: Map<string, Category>,
): Promise<Map<string, number>> {
  const starts = readRollover((await db.settings.get(ROLLOVER_SETTING))?.value);
  const out = new Map<string, number>();
  const ids = Object.keys(starts).filter((id) => compareText(starts[id] ?? "", month) <= 0);
  if (!ids.length) return out;
  const plans = new Map<string, Map<string, number>>();
  const spends = new Map<string, Map<string, number>>();
  for (const id of ids) {
    const months = await monthsBetween(starts[id] ?? month, month);
    const input = [];
    for (const m of months) {
      if (!plans.has(m)) plans.set(m, await plannedIn(db, m));
      if (!spends.has(m)) spends.set(m, await spentIn(db, m, categories));
      input.push({
        month: m,
        planned_cents: plans.get(m)?.get(id) ?? 0,
        spent_cents: spends.get(m)?.get(id) ?? 0,
      });
    }
    const result = await budgetRollover(input);
    out.set(id, result.months.at(-1)?.carried_in_cents ?? 0);
  }
  return out;
}

export interface RolloverOffer {
  categoryId: string;
  leftCents: number;
}

export interface RolloverView {
  /** Category id → what it carries into this month (rolling lines only). */
  carried: Map<string, number>;
  starts: Record<string, string>;
  /** Lines with money left last month that don't roll over yet, biggest first, up to 3. */
  offers: RolloverOffer[];
  offerHidden: boolean;
}

/** The month's carry and the carry-over offer, live with settings and entries. */
export function useRollover(month: string | null): RolloverView | null {
  const { db } = useDb();
  const lookups = useLookups();
  const settings = useLiveQuery(
    async () => ({
      starts: readRollover((await db.settings.get(ROLLOVER_SETTING))?.value),
      hidden: (await db.settings.get(ROLLOVER_OFFER_HIDDEN))?.value,
      stamp: await db.entries.count(),
      lines: await db.budget_lines.count(),
    }),
    [db],
  );
  const [view, setView] = useState<RolloverView | null>(null);
  useEffect(() => {
    if (!month || !lookups || !settings) return;
    let alive = true;
    void (async () => {
      const carried = await rolloverCarry(db, month, lookups.categories);
      const last = (await addMonths(`${month}-01`, -1)).slice(0, 7);
      const plan = await plannedIn(db, last);
      const spent = await spentIn(db, last, lookups.categories);
      const offers: RolloverOffer[] = [];
      for (const [id, planned] of plan) {
        const cat = lookups.categories.get(id);
        if (!cat || cat.bucket === "save" || settings.starts[id] || planned <= 0) continue;
        const left = planned - (spent.get(id) ?? 0);
        if (left > 0) offers.push({ categoryId: id, leftCents: left });
      }
      offers.sort((a, b) => b.leftCents - a.leftCents || compareText(a.categoryId, b.categoryId));
      if (alive)
        setView({
          carried,
          starts: settings.starts,
          offers: offers.slice(0, 3),
          offerHidden: settings.hidden === month,
        });
    })().catch(ignoreClosed);
    return () => {
      alive = false;
    };
  }, [db, lookups, settings, month]);
  return view;
}
