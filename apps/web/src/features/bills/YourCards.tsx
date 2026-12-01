import { Button, Card } from "@stackd/ui";
import { useState } from "react";
import { Word } from "../../app/layout/Word.tsx";
import { formatCents, formatMonth, todayIso } from "../../lib/format.ts";
import { DebtSheet } from "./DebtSheet.tsx";
import { type IssuerPayments, useCardPayments } from "./useCardPayments.ts";

/**
 * Your cards, at the top of Debt payoff (owner, November 30, 2026): what went to each card or
 * loan from the bank each month, the share of money in it took, and whether it's rising. A
 * card not tracked yet offers Track it (balance and rate), which puts it in the payoff plan.
 */
export function YourCards() {
  const view = useCardPayments(todayIso());
  const [track, setTrack] = useState<IssuerPayments | null>(null);
  if (!view) return null;
  const totalRecent = view.issuers.reduce((n, i) => n + (i.change?.recentCents ?? 0), 0);
  const totalBefore = view.issuers.reduce((n, i) => n + (i.change?.beforeCents ?? 0), 0);
  const known = view.issuers.some((i) => i.change);
  const word = !known
    ? "Paying"
    : totalRecent > totalBefore
      ? "Rising"
      : totalRecent < totalBefore
        ? "Falling"
        : "Steady";
  const month = formatMonth(`${view.lastMonth}-01`).split(" ")[0];
  return (
    <Card as="section" aria-labelledby="your-cards-h" className="your-cards">
      <p className="sk-card__eyebrow">Paid from your bank</p>
      <Word>{word}</Word>
      <h2 className="sk-card__title" id="your-cards-h">
        Your cards
      </h2>
      <p>
        {formatCents(view.lastMonthPaidCents)} to cards in {month}
        {view.shareBps !== null ? ` · ${Math.round(view.shareBps / 100)}% of money in` : ""}
      </p>
      <ul className="your-cards__list" aria-label="Paid to each card">
        {view.issuers.map((i) => (
          <li key={i.issuer} className="your-cards__row">
            <span className="your-cards__name">{i.issuer}</span>
            <MonthBars issuer={i} />
            <span className="your-cards__meta">
              {formatCents(i.lastMonthCents)} in {month}
              {i.change && i.change.recentCents !== i.change.beforeCents
                ? ` · ${i.change.recentCents > i.change.beforeCents ? "up" : "down"} ${formatCents(Math.abs(i.change.recentCents - i.change.beforeCents))} vs 3 months before`
                : ""}
            </span>
            {i.tracked ? (
              <span className="your-cards__tracked">
                Tracked · {formatCents(i.tracked.balance_cents)} left
                {progressText(i.tracked.balances)}
              </span>
            ) : (
              <Button size="sm" variant="secondary" onClick={() => setTrack(i)}>
                Track {i.issuer}
              </Button>
            )}
          </li>
        ))}
      </ul>
      <DebtSheet
        open={track !== null}
        debt={null}
        prefill={
          track
            ? {
                label: track.issuer,
                payee: track.issuer.toUpperCase(),
                usualCents: track.usualCents,
              }
            : null
        }
        onClose={() => setTrack(null)}
      />
    </Card>
  );
}

/** Six small bars, one per month, scaled to the card's biggest month. */
function MonthBars({ issuer }: { issuer: IssuerPayments }) {
  const top = Math.max(...issuer.months.map((m) => m.paid_cents), 1);
  return (
    <span
      className="your-cards__bars"
      role="img"
      aria-label={`${issuer.issuer} by month: ${issuer.months
        .map((m) => `${formatMonth(`${m.month}-01`).split(" ")[0]} ${formatCents(m.paid_cents)}`)
        .join(", ")}`}
    >
      {issuer.months.map((m) => (
        <span
          key={m.month}
          className="your-cards__bar"
          style={{ height: `${Math.max(4, Math.round((m.paid_cents / top) * 28))}px` }}
        />
      ))}
    </span>
  );
}

/** " · down $X since Oct" from the first balance given to now; nothing until there are two. */
export function progressText(history: Array<{ date: string; cents: number }> | undefined): string {
  if (!history || history.length < 2) return "";
  const first = history[0] as { date: string; cents: number };
  const now = history[history.length - 1] as { date: string; cents: number };
  if (first.cents === now.cents) return "";
  const since = formatMonth(`${first.date.slice(0, 7)}-01`).split(" ")[0];
  return ` · ${now.cents < first.cents ? "down" : "up"} ${formatCents(Math.abs(first.cents - now.cents))} since ${since}`;
}
