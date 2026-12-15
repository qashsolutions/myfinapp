import { addDays, iso, parseDate } from "@stackd/rules/dates";
import { useLiveQuery } from "dexie-react-hooks";
import { useEffect, useState } from "react";
import { covers, useCoverageStart } from "../../data/coverage.ts";
import { useDb } from "../../data/DbProvider.tsx";
import { counted, countedBetween, type Entry, ignoreClosed } from "../../data/db.ts";
import {
  addMonths,
  EngineError,
  engine,
  type MonthTotals,
  monthBounds,
  monthTotals,
  netChange,
  periodTotals,
} from "../../engine/bridge.ts";
import { compareText } from "../../lib/order.ts";
import { useLookups } from "../entries/useEntries.ts";
import { keptOf } from "./kept.ts";
import { toRuleEntry } from "./ruleEntries.ts";

export interface MonthView {
  bounds: { start: string; end: string } | null;
  entries: Entry[] | undefined;
  totals: MonthTotals | null;
  previous: MonthTotals | null;
  /** net − previous net; null until both months are known, or when the month before is partial */
  delta: number | null;
  /**
   * The month before is only partly in the data (it starts after its 1st): never compared
   * (invariant 51). False while loading.
   */
  previousPartial: boolean;
  /**
   * While the month is still going, the last day of the month before that was compared: the
   * same days so far, never the whole month (December 1, 2026). Null for a finished month.
   */
  previousThrough: string | null;
  rulesVersion: string | null;
  /** The month's amounts are past what the engine can add (too_large): say so, never "adding up". */
  tooLarge: boolean;
  /** The entries `totals` was added up from, set with it, so a view never pairs stale ones. */
  basis: Entry[] | null;
}

/**
 * In, Out and Kept for the month containing `asOf`, from the engine, live with the database.
 * The result is stored in computed_results with its rules_version so it can be reproduced.
 */
export function useMonthTotals(
  asOf: string,
  /** Home's own period (December 14, 2026): these dates instead of the month, never compared. */
  span: { start: string; end: string } | null = null,
): MonthView {
  const { db } = useDb();
  const lookups = useLookups();
  const coverage = useCoverageStart();
  const [bounds, setBounds] = useState<{ start: string; end: string } | null>(null);
  const [prevBounds, setPrevBounds] = useState<{ start: string; end: string } | null>(null);
  const [totals, setTotals] = useState<MonthTotals | null>(null);
  const [basis, setBasis] = useState<Entry[] | null>(null);
  const [previous, setPrevious] = useState<MonthTotals | null>(null);
  const [delta, setDelta] = useState<number | null>(null);
  const [through, setThrough] = useState<string | null>(null);
  const [tooLarge, setTooLarge] = useState(false);

  const spanStart = span?.start ?? null;
  const spanEnd = span?.end ?? null;
  useEffect(() => {
    let alive = true;
    if (spanStart && spanEnd) {
      setBounds({ start: spanStart, end: spanEnd });
      setPrevBounds(null);
      setPrevious(null);
      setDelta(null);
      setThrough(null);
      return;
    }
    void (async () => {
      const b = await monthBounds(asOf);
      const prevStart = await addMonths(b.start, -1);
      const pb = await monthBounds(prevStart);
      if (!alive) return;
      setBounds(b);
      setPrevBounds(pb);
    })().catch(ignoreClosed);
    return () => {
      alive = false;
    };
  }, [asOf, spanStart, spanEnd]);

  const entries = useLiveQuery(
    () => (bounds ? countedBetween(db, bounds.start, bounds.end) : Promise.resolve(undefined)),
    [db, bounds],
  );
  const prevEntries = useLiveQuery(
    () =>
      prevBounds
        ? countedBetween(db, prevBounds.start, prevBounds.end)
        : Promise.resolve(undefined),
    [db, prevBounds],
  );

  useEffect(() => {
    if (spanStart && bounds && entries && lookups) {
      let alive = true;
      void periodTotals(
        bounds.start,
        bounds.end,
        counted(entries).map((e) => toRuleEntry(e, lookups.categories)),
      )
        .then((t) => {
          if (!alive) return;
          setTooLarge(false);
          setTotals(t);
          setBasis(entries);
        })
        .catch((error: unknown) => {
          if (error instanceof EngineError && error.code === "too_large") {
            if (alive) setTooLarge(true);
            return;
          }
          ignoreClosed(error);
        });
      return () => {
        alive = false;
      };
    }
    if (!bounds || !prevBounds || !entries || !prevEntries || !lookups || coverage === undefined)
      return;
    let alive = true;
    void (async () => {
      const current = await monthTotals(
        bounds.start,
        counted(entries).map((e) => toRuleEntry(e, lookups.categories)),
      );
      // A month still going is compared with the same days of the month before (Dec 1–5 with
      // Nov 1–5), so day 1 never reads as "kept $4,000 less" against a whole month.
      const day = Number(asOf.slice(8, 10));
      const through =
        compareText(asOf, bounds.end) < 0
          ? (() => {
              const end = iso(addDays(parseDate(prevBounds.start), day - 1));
              return compareText(end, prevBounds.end) > 0 ? prevBounds.end : end;
            })()
          : null;
      const priorRows = counted(prevEntries).map((e) => toRuleEntry(e, lookups.categories));
      const prior = through
        ? await periodTotals(prevBounds.start, through, priorRows)
        : await monthTotals(prevBounds.start, priorRows);
      // Compared only when the data covers the whole month before (invariant 51).
      const change = covers(coverage, prevBounds.start)
        ? await netChange(keptOf(current), keptOf(prior))
        : null;
      if (!alive) return;
      setTooLarge(false);
      setTotals(current);
      setBasis(entries);
      setPrevious(prior);
      setThrough(through);
      setDelta(change);
      const version = engine.rulesVersion ?? "unknown";
      await db.computed_results.put({
        id: `month_totals:${current.start}`,
        kind: "month_totals",
        as_of: current.start,
        rules_version: version,
        payload: current,
        computed_at: new Date().toISOString(),
      });
    })().catch((error: unknown) => {
      // Past the engine's limit the month can't be added up: say so, never "adding up" forever
      // (QA, December 8, 2026).
      if (error instanceof EngineError && error.code === "too_large") {
        if (alive) setTooLarge(true);
        return;
      }
      ignoreClosed(error);
    });
    return () => {
      alive = false;
    };
  }, [db, asOf, bounds, prevBounds, entries, prevEntries, lookups, coverage, spanStart]);

  const previousPartial =
    coverage !== undefined &&
    prevBounds !== null &&
    previous !== null &&
    // Any entry that month, not only in the compared days: partial is about the data.
    (prevEntries ?? []).length > 0 &&
    !covers(coverage, prevBounds.start);
  return {
    bounds,
    entries,
    totals,
    previous,
    delta,
    previousPartial,
    previousThrough: through,
    rulesVersion: engine.rulesVersion,
    tooLarge,
    basis,
  };
}
