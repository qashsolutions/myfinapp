import { useLiveQuery } from "dexie-react-hooks";
import { useEffect, useState } from "react";
import { useCoverageStart } from "../../data/coverage.ts";
import { useDb } from "../../data/DbProvider.tsx";
import { counted, ignoreClosed } from "../../data/db.ts";
import {
  addDays,
  addMonths,
  fixedFlexible,
  monthBounds,
  monthTotals,
  type NetWorthPoint,
} from "../../engine/bridge.ts";
import { compareText } from "../../lib/order.ts";
import { useLookups } from "../entries/useEntries.ts";
import { toFlexEntry, useFixedOverrides } from "../fixed/useFixedFlexible.ts";
import { keptOf, savedOf, spentOf } from "../money/kept.ts";
import { toRuleEntry } from "../money/ruleEntries.ts";
import { historyOf, type NetWorthView, useNetWorth } from "../networth/useNetWorth.ts";

/** Investing's own category: what the save bucket sent to investments (defaults.ts). */
const INVESTING = "cat-investing";
/** Months drawn at most; older months still count toward "since" (about 10 years). */
const MAX_MONTHS = 120;

/** One month of Your money: what came in, where it went, what was kept (December 6, 2026). */
export interface MoneyMonth {
  /** YYYY-MM */
  month: string;
  start: string;
  end: string;
  /** The data starts after this month's 1st: shown, never compared (invariant 51). */
  partial: boolean;
  in_cents: number;
  out_cents: number;
  /** Bills and subscriptions: money out in a confirmed run, outside the save bucket. */
  fixed_cents: number;
  /** Everything else spent. */
  everyday_cents: number;
  /** Sent to savings, investing or extra on loans: not spent (countsAsSaved). */
  put_away_cents: number;
  /** Of what was put away, the part sent to Investing. */
  invested_cents: number;
  /** In − Spent: what stayed with the person, put away included. */
  kept_cents: number;
}

export interface MoneyTotals {
  in_cents: number;
  out_cents: number;
  fixed_cents: number;
  everyday_cents: number;
  put_away_cents: number;
  invested_cents: number;
  kept_cents: number;
}

export interface YourMoneyView {
  ready: boolean;
  /** The oldest day the person's data covers: statements, bank history or their own entries. */
  since: string | null;
  /** Newest first. */
  months: MoneyMonth[];
  totals: MoneyTotals | null;
  /** Whole months in a row, ending last month, that kept money; this month not yet counted. */
  keptStreak: number;
  worth: NetWorthView;
  /** Net worth at each month end since the data starts, oldest first, and today. */
  points: NetWorthPoint[];
  /** Net worth now less where it stood when the data starts; null until both are known. */
  changeSince: number | null;
  /** Net worth now less at last month's end. */
  changeMonth: number | null;
  /** Debts now less at the start: below zero is debt paid down. */
  debtChangeSince: number | null;
  /** Some of the change is things added since (a house typed in counts from that day). */
  addedLater: boolean;
}

const sum = (rows: MoneyMonth[], key: keyof MoneyTotals) =>
  rows.reduce((total, r) => total + r[key], 0);

/**
 * Your money (owner, December 6, 2026): what you own and owe, and every month's money in and
 * out, since the oldest day your data covers. Every figure is a rule's own (net worth history,
 * month totals, fixed vs flexible), only gathered here.
 */
export function useYourMoney(today: string): YourMoneyView {
  const { db } = useDb();
  const lookups = useLookups();
  const coverage = useCoverageStart();
  const overrides = useFixedOverrides();
  const worth = useNetWorth(today);
  const entries = useLiveQuery(() => db.entries.toArray(), [db]);
  const anchors = useLiveQuery(() => db.balance_anchors.toArray(), [db]);
  const debts = useLiveQuery(() => db.debts.toArray(), [db]);
  const items = useLiveQuery(() => db.net_worth_items.toArray(), [db]);
  const [state, setState] = useState<Omit<YourMoneyView, "worth">>({
    ready: false,
    since: null,
    months: [],
    totals: null,
    keptStreak: 0,
    points: [],
    changeSince: null,
    changeMonth: null,
    debtChangeSince: null,
    addedLater: false,
  });

  useEffect(() => {
    if (!entries || !lookups || !overrides || coverage === undefined) return;
    if (!anchors || !debts || !items || worth.loading) return;
    let alive = true;
    void (async () => {
      const thisMonth = await monthBounds(today);
      const first = coverage ? await monthBounds(coverage) : thisMonth;
      // Months from the oldest data to now, at most MAX_MONTHS drawn (newest kept).
      const starts: string[] = [];
      for (let s = first.start; compareText(s, thisMonth.start) <= 0; s = await addMonths(s, 1))
        starts.push(s);
      const shown = starts.slice(-MAX_MONTHS);
      const rows = counted(entries);
      const plain = rows.map((e) => toRuleEntry(e, lookups.categories));
      const flex = rows.map((e) => toFlexEntry(e, lookups.categories));
      const months: MoneyMonth[] = [];
      for (const start of shown) {
        const b = await monthBounds(start);
        const end = compareText(b.end, today) > 0 ? today : b.end;
        // Only this month's rows go to the engine, so long histories stay quick.
        const inMonth = <T extends { date: string; count_date?: string }>(r: T) => {
          const day = r.count_date ?? r.date;
          return compareText(day, b.start) >= 0 && compareText(day, b.end) <= 0;
        };
        const totals = await monthTotals(start, plain.filter(inMonth));
        const ff = await fixedFlexible(start, end, flex.filter(inMonth), overrides);
        const fixed = Math.max(0, ff.fixed_cents - ff.fixed_by_bucket.save);
        const spent = spentOf(totals);
        months.push({
          month: start.slice(0, 7),
          start: b.start,
          end,
          partial: coverage !== null && compareText(coverage, b.start) > 0,
          in_cents: totals.in_cents,
          out_cents: totals.out_cents,
          fixed_cents: Math.min(fixed, spent),
          everyday_cents: Math.max(0, spent - fixed),
          put_away_cents: savedOf(totals),
          invested_cents:
            totals.by_category.find((c) => c.category_id === INVESTING)?.out_cents ?? 0,
          kept_cents: keptOf(totals),
        });
      }
      const totals: MoneyTotals = {
        in_cents: sum(months, "in_cents"),
        out_cents: sum(months, "out_cents"),
        fixed_cents: sum(months, "fixed_cents"),
        everyday_cents: sum(months, "everyday_cents"),
        put_away_cents: sum(months, "put_away_cents"),
        invested_cents: sum(months, "invested_cents"),
        kept_cents: sum(months, "kept_cents"),
      };
      // Whole months that kept money, in a row, ending last month.
      let keptStreak = 0;
      for (const m of [...months].reverse().slice(1)) {
        if (m.partial || m.kept_cents <= 0) break;
        keptStreak += 1;
      }
      // Net worth: the day before the data starts, each month end since, and today.
      const dates = [await addDays(first.start, -1)];
      for (const s of shown.slice(1)) dates.push(await addDays(s, -1));
      dates.push(today);
      const { result, fixed } = await historyOf(worth.rows, dates, today, {
        anchors,
        entries,
        debts,
        items,
      });
      const known = result.points.filter((p) => p.net_cents !== null);
      const firstPoint = known[0] ?? null;
      const lastPoint = known[known.length - 1] ?? null;
      const monthEnd = result.points[result.points.length - 2] ?? null;
      if (!alive) return;
      setState({
        ready: true,
        since: coverage,
        months: months.reverse(),
        totals: months.length ? totals : null,
        keptStreak,
        points: result.points,
        changeSince:
          firstPoint && lastPoint && firstPoint !== lastPoint
            ? (lastPoint.net_cents ?? 0) - (firstPoint.net_cents ?? 0)
            : null,
        changeMonth:
          monthEnd?.net_cents != null && lastPoint?.net_cents != null && monthEnd !== lastPoint
            ? lastPoint.net_cents - monthEnd.net_cents
            : null,
        debtChangeSince:
          firstPoint?.debts_cents != null && lastPoint?.debts_cents != null
            ? lastPoint.debts_cents - firstPoint.debts_cents
            : null,
        addedLater: fixed.some((f) => compareText(f.since, dates[0] ?? today) > 0),
      });
    })().catch(ignoreClosed);
    return () => {
      alive = false;
    };
  }, [
    entries,
    lookups,
    overrides,
    coverage,
    anchors,
    debts,
    items,
    worth.loading,
    worth.rows,
    today,
  ]);

  return { ...state, worth };
}
