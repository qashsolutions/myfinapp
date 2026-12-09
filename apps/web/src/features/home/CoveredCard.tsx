import "../entries/entries.css";
import { Card } from "@stackd/ui";
import { useEffect, useId, useState } from "react";
import { Link } from "react-router";
import { Word } from "../../app/layout/Word.tsx";
import { daysUntil } from "../../engine/bridge.ts";
import { formatDay } from "../../lib/format.ts";
import { compareText } from "../../lib/order.ts";
import { useBoxWidth } from "../../lib/useBoxWidth.ts";
import type { ForecastView } from "../forecast/useForecast.ts";

export type CoveredView = "bar" | "days";
export const COVERED_VIEW_KEY = "stackd.covered.view";

function readView(): CoveredView {
  try {
    return localStorage.getItem(COVERED_VIEW_KEY) === "days" ? "days" : "bar";
  } catch {
    return "bar";
  }
}

/** How long the money lasts: days until the estimate first dips below the cushion. */
interface Covered {
  /** Days from today to the first short day, or to the window's last day when never short. */
  days: number;
  /** Days in the window, today to its last day. */
  horizon: number;
  short: boolean;
  /** The first short day, else the window's last day. */
  date: string;
  /** Each day of the window from today, in order. */
  window: string[];
}

function useCovered(forecast: ForecastView, today: string): Covered | null {
  const p = forecast.projection;
  const usable = Boolean(p) && !forecast.loading && !forecast.needsBalance && !forecast.payUnknown;
  const first = p?.shortfall ? p.first_short_date : null;
  const last = p?.days[p.days.length - 1]?.date ?? null;
  const dayList = (p?.days ?? [])
    .map((d) => d.date)
    .filter((d) => compareText(d, today) >= 0)
    .join(",");
  const [covered, setCovered] = useState<Covered | null>(null);
  useEffect(() => {
    // While the forecast is only working out again, the last answer stays: the card never
    // blinks out and back (QA, December 8, 2026: a tap in that moment was lost).
    if (forecast.loading) return;
    if (!usable || !last) {
      setCovered(null);
      return;
    }
    let alive = true;
    void (async () => {
      // Every count of days through the engine's calendar.
      const horizon = await daysUntil(today, last);
      const days = first ? Math.max(0, await daysUntil(today, first)) : horizon;
      if (!alive) return;
      setCovered({
        days,
        horizon,
        short: Boolean(first),
        date: first ?? last,
        // The window's days, today through its last day, one cell each: the picture's last day is
        // the one the line names, and a short last day is drawn red (QA, December 8, 2026).
        window: dayList.split(",").slice(0, Math.max(1, horizon + 1)),
      });
    })();
    return () => {
      alive = false;
    };
  }, [usable, first, last, today, dayList, forecast.loading]);
  return covered;
}

/** Red to green, today to the window's end, with a marker where the money runs short. */
function CoveredBar({ c }: { c: Covered }) {
  const [box, width] = useBoxWidth(320);
  const id = useId().replace(/:/g, "");
  const frac = c.horizon > 0 ? Math.min(1, c.days / c.horizon) : 1;
  const x = Math.round(Math.min(width - 2, Math.max(2, frac * width)));
  return (
    <div ref={box} className="covered__picture">
      <svg
        width={width}
        height={52}
        viewBox={`0 0 ${width} 52`}
        role="img"
        aria-label={
          c.short
            ? `Covered ${c.days} of ${c.horizon} days`
            : `Covered all ${c.horizon} days and past`
        }
      >
        <defs>
          <linearGradient id={`covered-${id}`} x1="0" x2="1" y1="0" y2="0">
            <stop offset="0%" className="covered__stop--bad" />
            <stop offset="100%" className="covered__stop--good" />
          </linearGradient>
        </defs>
        <rect x={0} y={12} width={width} height={12} rx={6} fill={`url(#covered-${id})`} />
        <path d={`M${x - 6},2 L${x + 6},2 L${x},10 Z`} className="covered__marker" />
        <rect x={x - 1.5} y={8} width={3} height={20} rx={1.5} className="covered__marker" />
        <text x={0} y={46} className="covered__label">
          Today
        </text>
        <text x={width} y={46} textAnchor="end" className="covered__label">
          {formatDay(c.window[c.window.length - 1] ?? c.date)}
        </text>
      </svg>
    </div>
  );
}

/** One cell a day: green while covered, red from the first short day, today outlined. */
function CoveredDays({ c }: { c: Covered }) {
  const [box, width] = useBoxWidth(320);
  const n = c.window.length;
  const gap = 2;
  const cell = Math.max(2, (width - gap * (n - 1)) / n);
  return (
    <div ref={box} className="covered__picture">
      <svg
        width={width}
        height={48}
        viewBox={`0 0 ${width} 48`}
        role="img"
        aria-label={
          c.short
            ? `${c.days} of ${n} days covered, short from ${formatDay(c.date)}`
            : `All ${n} days covered`
        }
      >
        {c.window.map((day, i) => {
          const ok = !c.short || compareText(day, c.date) < 0;
          return (
            <rect
              key={day}
              x={i * (cell + gap)}
              y={4}
              width={cell}
              height={20}
              rx={2}
              className={`covered__day covered__day--${ok ? "ok" : "short"}${i === 0 ? " covered__day--today" : ""}`}
            />
          );
        })}
        <text x={0} y={42} className="covered__label">
          Today
        </text>
        <text x={width} y={42} textAnchor="end" className="covered__label">
          {formatDay(c.window[n - 1] ?? c.date)}
        </text>
      </svg>
    </div>
  );
}

/**
 * Covered until (December 8, 2026): how many days the money lasts before the estimate first dips
 * below the cushion, from the forecast Home already runs. Hidden without a balance or pay, since
 * it never projects from zero. The person picks the picture: a bar or the days.
 */
export function CoveredCard({ forecast, today }: { forecast: ForecastView; today: string }) {
  const c = useCovered(forecast, today);
  const [view, setView] = useState<CoveredView>(readView);
  const name = useId();
  if (!c) return null;
  const choose = (v: CoveredView) => {
    setView(v);
    try {
      localStorage.setItem(COVERED_VIEW_KEY, v);
    } catch {
      /* private mode: still switches for this visit */
    }
  };
  const line = !c.short
    ? `Covered past ${formatDay(c.date)}.`
    : c.days === 0
      ? "Below your cushion today."
      : `Covered until ${formatDay(c.date)}.`;
  return (
    <Card as="section" aria-label="Covered until" className="covered">
      <Link to="/forecast" className="card-link" aria-label="Covered until, open Next 30 days">
        <h2 className="sk-card__title">Covered until</h2>
        <Word>{c.short ? "Short" : "Covered"}</Word>
        <p className="sk-card__hero">
          {c.short ? c.days : `${c.horizon}+`}
          <span className="sk-card__hero-unit">{c.days === 1 && c.short ? " day" : " days"}</span>
        </p>
        <p className="sk-card__eyebrow">{line} An estimate from your own history.</p>
      </Link>
      <fieldset className="segmented covered__switch">
        <legend className="sr-only">Show as</legend>
        {(
          [
            ["bar", "Bar"],
            ["days", "Days"],
          ] as const
        ).map(([value, label]) => (
          <label className="segmented__option" key={value}>
            <input
              className="segmented__input"
              type="radio"
              name={`covered-view-${name}`}
              // Named on the input itself, so the name never waits on the label's text (CI, Dec 9).
              aria-label={label}
              checked={view === value}
              onChange={() => choose(value)}
            />
            {label}
          </label>
        ))}
      </fieldset>
      {view === "days" ? <CoveredDays c={c} /> : <CoveredBar c={c} />}
    </Card>
  );
}
