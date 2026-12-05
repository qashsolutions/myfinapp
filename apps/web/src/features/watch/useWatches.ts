import { useLiveQuery } from "dexie-react-hooks";
import { useEffect, useState } from "react";
import { covers, useCoverageStart } from "../../data/coverage.ts";
import { useDb } from "../../data/DbProvider.tsx";
import { ignoreClosed } from "../../data/db.ts";
import { addMonths, budgetPace, monthBounds, ratioBps, roundDiv } from "../../engine/bridge.ts";
import { formatCents } from "../../lib/format.ts";
import { compareText } from "../../lib/order.ts";
import { BUDGET_LEVELS } from "../budget/pace.ts";
import { useLookups } from "../entries/useEntries.ts";
import { readWatches, WATCH_SETTING, type Watch, watchLineId, watchSpent } from "./watches.ts";

export interface WatchView {
  watch: Watch;
  spent: number;
  left: number;
  /** spent ÷ limit in bps from the engine, for the bar. */
  spentBps: number | null;
  daysLeft: number;
  /** One word of value first: Room, Close or Over (the budget alert's levels). */
  word: "Room" | "Close" | "Over";
  line: string;
}

export function useWatchList(): Watch[] | undefined {
  const { db } = useDb();
  return useLiveQuery(async () => readWatches((await db.settings.get(WATCH_SETTING))?.value), [db]);
}

/**
 * Every watch this month: spent so far, what's left, and its word from `budget.pace` at the
 * config's levels. Room says what's left a day (the engine's round_div over the days left with
 * today counted); Over says by how much. The closest to its limit comes first.
 */
export function useWatches(asOf: string): WatchView[] | undefined {
  const { db } = useDb();
  const lookups = useLookups();
  const watches = useWatchList();
  // Entries change the totals: a live count keeps the views fresh.
  const stamp = useLiveQuery(() => db.entries.count(), [db]);
  const [views, setViews] = useState<WatchView[] | undefined>(undefined);
  useEffect(() => {
    if (!watches || !lookups || stamp === undefined) return;
    let alive = true;
    void (async () => {
      const b = await monthBounds(asOf);
      const spent = await watchSpent(db, watches, b.start, asOf, lookups.categories);
      const pace = await budgetPace(
        asOf.slice(0, 7),
        asOf,
        watches.map((w) => ({
          category_id: watchLineId(w),
          planned_cents: w.limit_cents,
          spent_cents: spent.get(w.id) ?? 0,
        })),
        BUDGET_LEVELS,
      );
      const level = new Map(pace.items.map((i) => [i.category_id, i]));
      const out: WatchView[] = [];
      for (const w of watches) {
        const s = spent.get(w.id) ?? 0;
        const left = w.limit_cents - s;
        const item = level.get(watchLineId(w));
        const word = s > w.limit_cents ? "Over" : item ? "Close" : "Room";
        const days = pace.days_left;
        const perDay = left > 0 ? await roundDiv(left, days) : 0;
        out.push({
          watch: w,
          spent: s,
          left,
          spentBps: item?.spent_bps ?? (await ratioBps(s, w.limit_cents)),
          daysLeft: days,
          word,
          line:
            word === "Over"
              ? `${formatCents(-left)} over · ${days} ${days === 1 ? "day" : "days"} to go`
              : `${formatCents(left)} left · ${formatCents(perDay)} a day`,
        });
      }
      out.sort((a, b) => (b.spentBps ?? 0) - (a.spentBps ?? 0));
      if (alive) setViews(out);
    })().catch(ignoreClosed);
    return () => {
      alive = false;
    };
  }, [db, watches, lookups, asOf, stamp]);
  return views;
}

/**
 * The usual monthly spend on something (the limit's suggestion): the average of the last three
 * months the data covers whole (invariant 51), from the engine; null with none.
 */
export function useUsual(watch: Pick<Watch, "kind" | "value"> | null, asOf: string): number | null {
  const { db } = useDb();
  const lookups = useLookups();
  const coverage = useCoverageStart();
  const [usual, setUsual] = useState<number | null>(null);
  const kind = watch?.kind;
  const value = watch?.value;
  useEffect(() => {
    if (!kind || !value || !lookups || coverage === undefined) {
      setUsual(null);
      return;
    }
    let alive = true;
    void (async () => {
      const probe: Watch = { id: "usual", kind, value, label: "", limit_cents: 1, created_at: "" };
      const thisMonth = await monthBounds(asOf);
      let sum = 0;
      let months = 0;
      for (const back of [1, 2, 3]) {
        const b = await monthBounds(await addMonths(thisMonth.start, -back));
        if (!covers(coverage, b.start)) continue;
        sum +=
          (await watchSpent(db, [probe], b.start, b.end, lookups.categories)).get("usual") ?? 0;
        months += 1;
      }
      const avg = months > 0 && sum > 0 ? await roundDiv(sum, months) : null;
      if (alive) setUsual(avg);
    })().catch(ignoreClosed);
    return () => {
      alive = false;
    };
  }, [db, kind, value, lookups, coverage, asOf]);
  return usual;
}

export interface WatchSuggestion {
  categoryId: string;
  label: string;
  cents: number;
  /** "last month", or "so far this month" when last month isn't whole in the data. */
  when: string;
}

/**
 * Something worth watching, said first (owner, December 5, 2026): the biggest wants of the last
 * whole month (else this month so far) that aren't watched yet, up to three.
 */
export function useWatchSuggestions(asOf: string, watched: Watch[] | undefined): WatchSuggestion[] {
  const { db } = useDb();
  const lookups = useLookups();
  const coverage = useCoverageStart();
  const [list, setList] = useState<WatchSuggestion[]>([]);
  useEffect(() => {
    if (!lookups || coverage === undefined || !watched) return;
    let alive = true;
    void (async () => {
      const now = await monthBounds(asOf);
      const last = await monthBounds(await addMonths(now.start, -1));
      const whole = covers(coverage, last.start);
      const [start, end] = whole ? [last.start, last.end] : [now.start, asOf];
      const wants = [...lookups.categories.values()].filter(
        (c) => c.kind === "expense" && c.bucket === "want",
      );
      const taken = new Set(watched.filter((w) => w.kind === "category").map((w) => w.value));
      const probes: Watch[] = wants
        .filter((c) => !taken.has(c.id))
        .map((c) => ({
          id: c.id,
          kind: "category",
          value: c.id,
          label: c.name,
          limit_cents: 1,
          created_at: "",
        }));
      const spent = await watchSpent(db, probes, start, end, lookups.categories);
      const out = probes
        .map((p) => ({
          categoryId: p.value,
          label: p.label,
          cents: spent.get(p.id) ?? 0,
          when: whole ? "last month" : "so far this month",
        }))
        .filter((s) => s.cents > 0)
        .sort((a, b) => b.cents - a.cents || compareText(a.categoryId, b.categoryId))
        .slice(0, 3);
      if (alive) setList(out);
    })().catch(ignoreClosed);
    return () => {
      alive = false;
    };
  }, [db, lookups, coverage, asOf, watched]);
  return list;
}
