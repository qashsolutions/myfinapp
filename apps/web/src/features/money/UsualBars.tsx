import "./usual.css";

import { Card } from "@stackd/ui";
import { useEffect, useState } from "react";
import { Word } from "../../app/layout/Word.tsx";
import { firstWholeMonth, useCoverageStart } from "../../data/coverage.ts";
import { counted, type Entry, ignoreClosed } from "../../data/db.ts";
import {
  addMonths,
  cashSeries,
  monthBounds,
  roundDiv,
  type SeriesStep,
} from "../../engine/bridge.ts";
import { formatCents, formatMonthAbbr, formatMonthShort } from "../../lib/format.ts";
import { compareText } from "../../lib/order.ts";
import { useLookups } from "../entries/useEntries.ts";
import { toRuleEntry } from "./ruleEntries.ts";

/** Months shown: this one and the eleven before. */
export const USUAL_MONTHS = 12;

export interface UsualView {
  steps: SeriesStep[];
  /** Out a month over the whole months shown, months with nothing counted as 0; null with none. */
  usual_cents: number | null;
  whole_months: number;
  this_month: string;
}

/**
 * A merchant's or a category's money out by month with the usual (December 7, 2026, after
 * Monarch's merchant and category pages): only months the data covers whole count toward it
 * (invariant 51), and never the month still going.
 */
export function useUsual(entries: Entry[] | undefined, today: string): UsualView | null {
  const lookups = useLookups();
  const from = useCoverageStart();
  const [view, setView] = useState<UsualView | null>(null);
  useEffect(() => {
    if (!entries || !lookups || from === undefined) return;
    let alive = true;
    void (async () => {
      const month = await monthBounds(today);
      const start = (await monthBounds(await addMonths(month.start, -(USUAL_MONTHS - 1)))).start;
      const series = await cashSeries(
        start,
        today,
        "month",
        counted(entries).map((e) => toRuleEntry(e, lookups.categories)),
      );
      const whole = await firstWholeMonth(from);
      const counts = series.steps.filter(
        (s) =>
          whole !== null &&
          compareText(s.start, whole) >= 0 &&
          compareText(s.start, month.start) < 0,
      );
      const total = counts.reduce((sum, s) => sum + s.out_cents, 0);
      const usual = counts.length ? await roundDiv(total, counts.length) : null;
      if (alive)
        setView({
          steps: series.steps,
          usual_cents: usual,
          whole_months: counts.length,
          this_month: month.start,
        });
    })().catch(ignoreClosed);
    return () => {
      alive = false;
    };
  }, [entries, lookups, from, today]);
  return view;
}

export function UsualCard({ view }: { view: UsualView }) {
  const top = Math.max(view.usual_cents ?? 0, ...view.steps.map((s) => s.out_cents), 1);
  const pct = (cents: number) => `${Math.round((cents / top) * 1000) / 10}%`;
  const label = `${view.steps
    .map((s) => `${formatMonthShort(s.start)} ${formatCents(s.out_cents)}`)
    .join(
      ", ",
    )}${view.usual_cents !== null ? `. Usual ${formatCents(view.usual_cents)} a month.` : "."}`;
  return (
    <Card as="div" role="group" aria-label="By month">
      <Word>Usual</Word>
      {view.usual_cents !== null ? (
        <p className="sk-card__hero">
          {formatCents(view.usual_cents)} <span className="sk-card__hero-unit">a month</span>
        </p>
      ) : null}
      <p>
        {view.usual_cents !== null
          ? `From ${view.whole_months} whole ${view.whole_months === 1 ? "month" : "months"}.`
          : "Shows after one whole month here."}
      </p>
      <div className="usual-bars" role="img" aria-label={label}>
        {view.usual_cents !== null ? (
          <span className="usual-bars__line" style={{ bottom: pct(view.usual_cents) }} />
        ) : null}
        {view.steps.map((s) => (
          <span key={s.start} className="usual-bars__col">
            <span
              className={`usual-bars__bar${s.start === view.this_month ? " usual-bars__bar--now" : ""}`}
              style={{ height: pct(s.out_cents) }}
            />
          </span>
        ))}
      </div>
      <div className="usual-bars__axis" aria-hidden="true">
        {view.steps.map((s) => (
          <span key={s.start}>{formatMonthAbbr(s.start).slice(0, 1)}</span>
        ))}
      </div>
      <p className="usual-bars__key">
        <span className="usual-bars__dash" aria-hidden="true" /> Usual · this month so far in color
      </p>
    </Card>
  );
}
