import "../money/usual.css";

import { Card } from "@stackd/ui";
import { Word } from "../../app/layout/Word.tsx";
import type { OrderMonths } from "../../engine/bridge.ts";
import { formatCents, formatDollars, formatMonthAbbr, formatMonthShort } from "../../lib/format.ts";

/**
 * Store orders at a glance (December 8, 2026; owner: "show how much has been spent in the
 * current month, a summary visual on top"): this month's orders from the orders themselves, so
 * it works with no charge matched. More / Less against the same days of last month only when
 * the orders read cover last month whole; the bars are six months with the usual dashed, each with its amount on top (no y-axis).
 */
export function OrdersSummary({ m }: { m: OrderMonths }) {
  const word =
    m.change_cents === null
      ? "Spent"
      : m.change_cents > 0
        ? "More"
        : m.change_cents < 0
          ? "Less"
          : "Steady";
  const top = Math.max(m.usual_cents ?? 0, ...m.steps.map((s) => s.cents), 1);
  const pct = (cents: number) => `${Math.round((cents / top) * 1000) / 10}%`;
  const now = m.steps[m.steps.length - 1]?.month;
  const label = `${m.steps
    .map((s) => `${formatMonthShort(`${s.month}-01`)} ${formatCents(s.cents)}`)
    .join(", ")}${m.usual_cents !== null ? `. Usual ${formatCents(m.usual_cents)} a month.` : "."}`;
  return (
    <Card as="div" role="group" aria-label="Amazon this month">
      <Word>{word}</Word>
      <p className="sk-card__hero">
        {formatCents(m.this_month_cents)} <span className="sk-card__hero-unit">this month</span>
      </p>
      <p>
        {m.this_month_count} {m.this_month_count === 1 ? "order" : "orders"}.
        {m.change_cents
          ? ` ${formatCents(Math.abs(m.change_cents))} ${m.change_cents > 0 ? "more" : "less"} than last month so far.`
          : m.change_cents === 0
            ? " Same as last month so far."
            : ""}
      </p>
      <div className="usual-bars usual-bars--values" role="img" aria-label={label}>
        {m.usual_cents !== null ? (
          <span className="usual-bars__line" style={{ bottom: pct(m.usual_cents) }} />
        ) : null}
        {m.steps.map((s) => (
          <span key={s.month} className="usual-bars__col">
            <span className="usual-bars__value" style={{ bottom: pct(s.cents) }} aria-hidden="true">
              {s.cents > 0 ? formatDollars(s.cents) : ""}
            </span>
            <span
              className={`usual-bars__bar${s.month === now ? " usual-bars__bar--now" : ""}`}
              style={{ height: pct(s.cents) }}
            />
          </span>
        ))}
      </div>
      <div className="usual-bars__axis" aria-hidden="true">
        {m.steps.map((s) => (
          <span key={s.month}>{formatMonthAbbr(`${s.month}-01`)}</span>
        ))}
      </div>
      <p className="usual-bars__key">
        {m.usual_cents !== null ? (
          <>
            <span className="usual-bars__dash" aria-hidden="true" /> Usual{" "}
            {formatCents(m.usual_cents)} a month · this month in color
          </>
        ) : (
          "Usual shows after one whole month of orders."
        )}
      </p>
    </Card>
  );
}
