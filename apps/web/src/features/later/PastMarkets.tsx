import history from "@stackd/rules/market_history";
import { Card } from "@stackd/ui";
import { useEffect, useState } from "react";
import { Word } from "../../app/layout/Word.tsx";
import { growthHistory, type PastMarkets } from "../../engine/bridge.ts";
import { formatCentsTidy } from "../../lib/format.ts";
import type { LaterPlan } from "./useLaterPlan.ts";

interface MarketYear {
  year: number;
  real_bps: number;
}
const TABLE = history as unknown as { first: number; last: number; years: MarketYear[] };
/** After inflation, so every run ends in today's money (owner decision, December 7, 2026). */
const REAL = TABLE.years.map((y) => ({ year: y.year, bps: y.real_bps }));

/**
 * In past markets (owner decision, December 7, 2026; after Monarch's "Chance of Success", built
 * our way): the person's Later plan replayed through every run of real past years since 1928,
 * in today's money, through `growth.history`. History, never a prediction or a probability.
 */
export function usePastMarkets(plan: LaterPlan | null | undefined): PastMarkets | null {
  const [out, setOut] = useState<PastMarkets | null>(null);
  useEffect(() => {
    if (!plan) return;
    let alive = true;
    void growthHistory({
      years: plan.retire_age - plan.age_now,
      start_cents: plan.start_cents,
      yearly_add_cents: plan.monthly_cents * 12,
      target_cents: plan.target_cents,
      returns: REAL,
    })
      .then((r) => {
        if (alive) setOut(r);
      })
      .catch(() => {
        // too big to count to the cent (Later says so already), or a closed database
        if (alive) setOut(null);
      });
    return () => {
      alive = false;
    };
  }, [plan]);
  return out;
}

export function pastWord(p: PastMarkets, hasGoal: boolean): "Past" | "Held" | "Short" | "Mixed" {
  if (!hasGoal || p.count === 0) return "Past";
  if (p.reached_count === p.count) return "Held";
  return p.reached_count === 0 ? "Short" : "Mixed";
}

export function PastMarketsCard({ plan }: { plan: LaterPlan }) {
  const p = usePastMarkets(plan);
  if (!p) return null;
  const years = plan.retire_age - plan.age_now;
  const goal = plan.target_cents > 0;
  if (p.count === 0)
    return (
      <Card as="div" role="group" aria-label="In past markets">
        <Word>Past</Word>
        <p>
          {years} years is longer than our history. We have {TABLE.years.length} years.
        </p>
      </Card>
    );
  const label = `${p.windows
    .map((w) => `${w.start_year} ${w.reached ? "reached" : "short"}`)
    .join(", ")}`;
  return (
    <Card as="div" role="group" aria-label="In past markets">
      <p className="sk-card__eyebrow">In past markets</p>
      <Word>{pastWord(p, goal)}</Word>
      <p>
        {goal
          ? `Reached your goal in ${p.reached_count} of ${p.count} runs.`
          : `Set a goal to compare ${p.count} runs.`}
      </p>
      {goal ? (
        <div className="past-strip" role="img" aria-label={`Each start year: ${label}.`}>
          {p.windows.map((w) => (
            <span
              key={w.start_year}
              className={`past-strip__year${w.reached ? " past-strip__year--ok" : " past-strip__year--short"}`}
            />
          ))}
        </div>
      ) : null}
      <p className="past-strip__ends" aria-hidden="true">
        <span>{p.windows[0]?.start_year}</span>
        <span>{p.windows[p.windows.length - 1]?.start_year}</span>
      </p>
      <ul className="past-facts">
        {p.worst ? (
          <li>
            Lowest: a {p.worst.start_year} start, {formatCentsTidy(p.worst.end_cents)}.
          </li>
        ) : null}
        {p.median_cents !== null ? <li>Middle: {formatCentsTidy(p.median_cents)}.</li> : null}
        {p.best ? (
          <li>
            Highest: a {p.best.start_year} start, {formatCentsTidy(p.best.end_cents)}.
          </li>
        ) : null}
      </ul>
      <p className="pc-line">
        Each run is {years} real years since {TABLE.first}. In today's money. History, not a
        promise.
      </p>
    </Card>
  );
}
