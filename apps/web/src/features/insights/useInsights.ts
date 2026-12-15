import { useLiveQuery } from "dexie-react-hooks";
import { useEffect, useMemo, useState } from "react";
import { useCoverageStart } from "../../data/coverage.ts";
import { useDb } from "../../data/DbProvider.tsx";
import { counted, entriesBetween, ignoreClosed } from "../../data/db.ts";
import {
  addMonths,
  engine,
  type LumpyBills,
  lumpyBills,
  monthBounds,
  type SeasonalFlag,
  seasonalSpikes,
  type UsualFlag,
  vsUsual,
} from "../../engine/bridge.ts";
import { useLookups } from "../entries/useEntries.ts";
import { readableInterval } from "../forecast/intervals.ts";
import { countsAsSaved, toRuleEntry } from "../money/ruleEntries.ts";
import { type ExpectedMap, useExpected } from "./expected.ts";
import { THRESHOLDS } from "./thresholds.ts";

/** Spending running above usual, and saving or investing running above usual (a plus). */
export interface MoreThanUsual {
  months_used: number;
  /** Spending only: what "running higher" and "try spending less" are about. */
  flagged: UsualFlag[];
  /** Saving and investing above usual (December 15, 2026: more invested is never a warning). */
  savedMore: UsualFlag[];
  /** The categories marked "It's expected", read with `flagged` so the two never disagree. */
  expected?: ExpectedMap;
}

/**
 * Categories running above the same days of the last 3 months (fast-follow 8). Only months the
 * data covers from their 1st count as usual (invariant 51). Saving and investing come back apart
 * in `savedMore`, so no reader ever tells the person to spend less on them. A category the person
 * marked "It's expected" (`watch.expected`) is left out of `flagged` here, so every reader (Watch
 * out, Running higher than usual, First look, SpendingWatch, Debt payoff's move) follows it.
 */
export function useMoreThanUsual(asOf: string): MoreThanUsual | null {
  const { db } = useDb();
  const lookups = useLookups();
  const coverage = useCoverageStart();
  const [start, setStart] = useState<string | null>(null);
  const [result, setResult] = useState<MoreThanUsual | null>(null);
  const expected = useExpected();
  useEffect(() => {
    let alive = true;
    void (async () => {
      const bounds = await monthBounds(asOf);
      const first = await addMonths(bounds.start, -3);
      if (alive) setStart(first);
    })().catch(ignoreClosed);
    return () => {
      alive = false;
    };
  }, [asOf]);
  const entries = useLiveQuery(
    () => (start ? entriesBetween(db, start, asOf) : Promise.resolve(undefined)),
    [db, start, asOf],
  );
  useEffect(() => {
    if (!entries || !lookups || coverage === undefined) return;
    let alive = true;
    void (async () => {
      const out = await vsUsual(
        asOf,
        counted(entries).map((e) => toRuleEntry(e, lookups.categories)),
        THRESHOLDS,
        3,
        coverage,
      );
      if (!alive) return;
      const saved = (f: UsualFlag) => countsAsSaved(lookups.categories.get(f.category_id));
      setResult({
        months_used: out.months_used,
        flagged: out.flagged.filter((f) => !saved(f)),
        savedMore: out.flagged.filter(saved),
      });
      await db.computed_results.put({
        id: `vs_usual:${asOf}`,
        kind: "vs_usual",
        as_of: asOf,
        rules_version: engine.rulesVersion ?? "unknown",
        payload: out,
        computed_at: new Date().toISOString(),
      });
    })().catch(ignoreClosed);
    return () => {
      alive = false;
    };
  }, [db, entries, lookups, asOf, coverage]);
  return useMemo(
    () =>
      result && expected
        ? {
            ...result,
            flagged: result.flagged.filter((f) => !expected[f.category_id]),
            expected,
          }
        : null,
    [result, expected],
  );
}

/** Quarterly / yearly bills ahead and last year's high months coming up (fast-follow 8). */
export function useBiggerMonths(asOf: string): {
  lumpy: LumpyBills | null;
  seasonal: { months_of_history: number; flagged: SeasonalFlag[] } | null;
} {
  const { db } = useDb();
  const lookups = useLookups();
  const coverage = useCoverageStart();
  const series = useLiveQuery(
    async () =>
      (await db.recurring_series.where("status").equals("confirmed").toArray()).filter((s) =>
        readableInterval(s.interval),
      ),
    [db],
  );
  const [start, setStart] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    void (async () => {
      const bounds = await monthBounds(asOf);
      const first = await addMonths(bounds.start, -13);
      if (alive) setStart(first);
    })().catch(ignoreClosed);
    return () => {
      alive = false;
    };
  }, [asOf]);
  const entries = useLiveQuery(
    () => (start ? entriesBetween(db, start, asOf) : Promise.resolve(undefined)),
    [db, start, asOf],
  );
  const [lumpy, setLumpy] = useState<LumpyBills | null>(null);
  const [seasonal, setSeasonal] = useState<{
    months_of_history: number;
    flagged: SeasonalFlag[];
  } | null>(null);
  useEffect(() => {
    if (!series) return;
    let alive = true;
    void (async () => {
      const out = await lumpyBills(
        asOf,
        series.map((s) => ({
          payee: s.label,
          kind: s.kind,
          expected_cents: s.expected_cents,
          interval: s.interval,
          next_date: s.next_date,
        })),
        THRESHOLDS,
        12,
      );
      if (alive) setLumpy(out);
    })().catch(ignoreClosed);
    return () => {
      alive = false;
    };
  }, [series, asOf]);
  useEffect(() => {
    if (!entries || !lookups || coverage === undefined) return;
    let alive = true;
    void (async () => {
      const out = await seasonalSpikes(
        asOf,
        counted(entries).map((e) => toRuleEntry(e, lookups.categories)),
        THRESHOLDS,
        coverage,
      );
      if (alive) setSeasonal(out);
    })().catch(ignoreClosed);
    return () => {
      alive = false;
    };
  }, [entries, lookups, asOf, coverage]);
  return { lumpy, seasonal };
}
