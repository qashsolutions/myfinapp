import { Card } from "@stackd/ui";
import { useEffect, useState } from "react";
import { Word } from "../../app/layout/Word.tsx";
import { type Bucket, type BudgetSummary, ratioBps, roundDiv } from "../../engine/bridge.ts";
import { formatCents } from "../../lib/format.ts";

/** Bars (the bucket cards and lines as they were) or a Ring on top (December 8, 2026). */
export type BudgetLook = "bars" | "ring";
export const BUDGET_VIEW_KEY = "stackd.budget.view";

/** The person's choice, remembered on this device like Next 30 days' List / Calendar. */
export function useBudgetLook(): [BudgetLook, (look: BudgetLook) => void] {
  const [look, setLook] = useState<BudgetLook>(() => {
    try {
      return localStorage.getItem(BUDGET_VIEW_KEY) === "ring" ? "ring" : "bars";
    } catch {
      return "bars";
    }
  });
  const choose = (next: BudgetLook) => {
    setLook(next);
    try {
      localStorage.setItem(BUDGET_VIEW_KEY, next);
    } catch {
      /* private mode: still switches for this visit */
    }
  };
  return [look, choose];
}

export function BudgetLookSwitch({
  value,
  onPick,
}: {
  value: BudgetLook;
  onPick: (look: BudgetLook) => void;
}) {
  return (
    <fieldset className="segmented budget-look" style={{ border: 0, margin: 0 }}>
      <legend className="sr-only">Show as</legend>
      {(
        [
          ["bars", "Bars"],
          ["ring", "Ring"],
        ] as const
      ).map(([v, label]) => (
        <label className="segmented__option" key={v}>
          <input
            className="segmented__input"
            type="radio"
            name="budget-view"
            checked={value === v}
            onChange={() => onPick(v)}
          />
          {label}
        </label>
      ))}
    </fieldset>
  );
}

const SIZE = 128;
const STROKE = 14;
const R = (SIZE - STROKE) / 2;
const CIRC = 2 * Math.PI * R;

type Slice = { key: string; bucket: Bucket; cents: number };

/**
 * The month as one ring: what's spent of the plan, split by bucket (the bucket method) or by
 * category (zero-based) in the bucket colours, grey for what's left; full and red when over.
 * Every figure is the engine's: planned, spent and left are `budget.summary`'s bucket fields
 * added up, and the percent is `money.ratio_bps` rounded by `money.round_div`.
 */
export function BudgetRing({ summary }: { summary: BudgetSummary }) {
  let planned = 0;
  let spent = 0;
  let left = 0;
  for (const b of summary.buckets) {
    planned += b.planned_cents;
    spent += b.spent_cents;
    left += b.left_cents;
  }
  const over = left < 0;
  const [pct, setPct] = useState<number | null>(null);
  useEffect(() => {
    let alive = true;
    void (async () => {
      const bps = await ratioBps(spent, planned);
      const whole = bps === null ? null : await roundDiv(bps, 100);
      if (alive) setPct(whole);
    })();
    return () => {
      alive = false;
    };
  }, [spent, planned]);

  const slices: Slice[] =
    summary.method === "50_30_20"
      ? summary.buckets
          .filter((b) => b.spent_cents > 0)
          .map((b) => ({ key: b.bucket, bucket: b.bucket, cents: b.spent_cents }))
      : summary.categories
          .filter((c): c is typeof c & { bucket: Bucket } => c.bucket !== null && c.spent_cents > 0)
          .map((c) => ({ key: c.category_id, bucket: c.bucket, cents: c.spent_cents }));

  // Arc lengths are drawing only; the numbers on screen come from the engine above. Together the
  // arcs cover spent ÷ planned of the circle, each slice its share of the spending, so a refund
  // elsewhere never lets one arc run past the ring (QA, December 8, 2026).
  const sliced = slices.reduce((t, s) => t + s.cents, 0);
  const filled = planned > 0 ? (CIRC * Math.min(Math.max(spent, 0), planned)) / planned : 0;
  let at = 0;
  const arcs = over
    ? []
    : slices.map((s) => {
        const len = sliced > 0 ? (filled * s.cents) / sliced : 0;
        const arc = { ...s, start: at, len: slices.length > 1 && len > 4 ? len - 2 : len };
        at += len;
        return arc;
      });
  const word = over ? "Over" : left > 0 ? "Room" : spent > 0 ? "Steady" : "Start";
  const pctText = pct === null ? "" : `${pct}%`;
  const label = `${formatCents(spent)} spent of ${formatCents(planned)} planned${
    pct === null ? "" : `, ${pct}%`
  }. ${over ? `${formatCents(-left)} over` : `${formatCents(left)} left`}.`;

  return (
    <Card as="section" aria-label="This month's budget" className="budget-ring">
      <Word>{word}</Word>
      <div className="budget-ring__body">
        <dl className="budget-ring__rows">
          <div className="budget-ring__row">
            <dt>{over ? "Over" : "Left"}</dt>
            <dd className={over ? "budget-ring__over" : "budget-ring__left"}>
              {formatCents(over ? -left : left)}
            </dd>
          </div>
          <div className="budget-ring__row">
            <dt>Spent</dt>
            <dd>{formatCents(spent)}</dd>
          </div>
          <div className="budget-ring__row">
            <dt>Planned</dt>
            <dd>{formatCents(planned)}</dd>
          </div>
        </dl>
        <div className="budget-ring__chart">
          <svg
            role="img"
            aria-label={label}
            width={SIZE}
            height={SIZE}
            viewBox={`0 0 ${SIZE} ${SIZE}`}
          >
            <circle
              className={over ? "budget-ring__track--over" : "budget-ring__track"}
              cx={SIZE / 2}
              cy={SIZE / 2}
              r={R}
              fill="none"
              strokeWidth={STROKE}
            />
            {arcs.map((a) => (
              <circle
                key={a.key}
                className={`budget-ring__arc budget-ring__arc--${a.bucket}`}
                cx={SIZE / 2}
                cy={SIZE / 2}
                r={R}
                fill="none"
                strokeWidth={STROKE}
                strokeDasharray={`${a.len} ${CIRC - a.len}`}
                strokeDashoffset={-a.start}
                transform={`rotate(-90 ${SIZE / 2} ${SIZE / 2})`}
              />
            ))}
          </svg>
          <span className="budget-ring__pct" aria-hidden="true">
            {pctText}
          </span>
        </div>
      </div>
    </Card>
  );
}
