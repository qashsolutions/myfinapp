import "./cards.css";

import { Card, Chip, ProgressBar } from "@stackd/ui";
import type { CardTrend } from "../../engine/bridge.ts";
import { shortAccountName } from "../../lib/accountName.ts";
import { formatCents, formatDay, todayIso } from "../../lib/format.ts";
import { cardText, type MomentType } from "../../moments/catalog.ts";
import { CardTrendLine } from "../credit/CreditHabits.tsx";
import { useCreditCards } from "../credit/useCreditCards.ts";
import { aprText } from "./DebtList.tsx";
import { type LinkedCardView, owesNothing, useLinkedCards } from "./useLinkedCards.ts";

/**
 * Chunk 3.5 (Connected): each linked card as the issuer reports it. Visual first: the
 * statement balance, a due-date countdown, the share of the limit in use, then the plan to pay
 * the statement in full split across paydays. Read-only: nothing here moves money.
 */
export function LinkedCards() {
  const today = todayIso();
  const cards = useLinkedCards(today);
  const credit = useCreditCards(today);
  if (!cards || cards.length === 0) return null;
  const trends = new Map((credit ?? []).map((c) => [c.account.id, c.trend]));
  return (
    <section aria-labelledby="linked-cards-h" className="linked-cards">
      <h2 className="section-title" id="linked-cards-h">
        Your cards
      </h2>
      {cards.map((c) => (
        <CardFacts key={c.account.id} view={c} trend={trends.get(c.account.id)} />
      ))}
      <p className="auth__fineprint">
        This comes from your card company. Qash can only read it. Qash never pays or moves money.
      </p>
    </section>
  );
}

function dueChip(days: number | null, overdue: boolean, paid: boolean) {
  // A statement paid is never past due, whatever its date (found by the timeline evaluation,
  // November 29, 2026: "Past due" beside "Paid in full").
  if (paid && !overdue) return <Chip tone="success">Paid</Chip>;
  if (overdue || (days !== null && days < 0)) return <Chip tone="danger">Past due</Chip>;
  if (days === null) return null;
  const text = days === 0 ? "Due today" : `Due in ${days} ${days === 1 ? "day" : "days"}`;
  return <Chip tone={days <= 3 ? "warning" : "neutral"}>{text}</Chip>;
}

function planLine(view: LinkedCardView): string | null {
  const plan = view.plan;
  if (!plan) return null;
  const date = plan.due_date ? formatDay(plan.due_date) : "";
  const amount = formatCents(plan.remaining_cents);
  const type: Record<string, MomentType | null> = {
    plan: "card_plan",
    no_payday: "card_no_payday",
    paid: "card_paid",
    past_due: "card_past_due",
    no_due_date: "card_no_due_date",
    no_balance: null,
  };
  const t = type[plan.status];
  return t
    ? cardText(t, { amount, date, card: shortAccountName(view.account) }, view.account.id)
    : null;
}

function CardFacts({ view, trend }: { view: LinkedCardView; trend?: CardTrend }) {
  const { account, detail, utilization, plan } = view;
  const name = `${shortAccountName(account)}${account.last4 ? ` ••${account.last4}` : ""}`;
  const pct = utilization.utilization_bps;
  const line = planLine(view);
  return (
    <Card as="article" aria-label={name} className="card-facts">
      <div className="card-facts__top">
        <span className="card-facts__name">{name}</span>
        {/* $0 owed now: Clear (owner, November 30, 2026), never a due date to worry about. */}
        {owesNothing(view) && !detail.is_overdue ? (
          <Chip tone="success">Clear</Chip>
        ) : (
          dueChip(plan?.days_left ?? null, detail.is_overdue, plan?.status === "paid")
        )}
      </div>
      <p className="card-facts__balance">
        {detail.statement_balance_cents !== null
          ? formatCents(detail.statement_balance_cents)
          : "No statement yet"}
        <span className="card-facts__sub">
          {/* The bank's last statement with its date, never read as today's balance (owner,
              November 30, 2026) */}
          {detail.statement_date
            ? `Last statement ${formatDay(detail.statement_date)}`
            : "Last statement"}
          {detail.due_date ? ` · due ${formatDay(detail.due_date)}` : ""}
        </span>
      </p>

      {pct !== null && detail.limit_cents ? (
        <div className="card-facts__use">
          <ProgressBar
            fraction={pct / 10000}
            label={`${name} limit used`}
            valueText={`${Math.round(pct / 100)}% of ${formatCents(detail.limit_cents)} limit`}
            showText
            tone={pct >= 10000 ? "danger" : pct >= 3000 ? "warning" : "accent"}
          />
          <p className="card-facts__hint">Lenders check how much credit you use.</p>
        </div>
      ) : null}

      <dl className="card-facts__grid">
        <div>
          <dt>Minimum</dt>
          <dd>{detail.minimum_cents !== null ? formatCents(detail.minimum_cents) : "—"}</dd>
        </div>
        <div>
          <dt>Limit</dt>
          <dd>{detail.limit_cents !== null ? formatCents(detail.limit_cents) : "—"}</dd>
        </div>
        <div>
          <dt>APR</dt>
          <dd>{detail.apr_bps !== null ? aprText(detail.apr_bps).replace(" APR", "") : "—"}</dd>
        </div>
      </dl>

      {trend ? <CardTrendLine trend={trend} /> : null}
      {line ? <p className="insight__kind">{line}</p> : null}
      {plan && plan.status === "plan" && plan.payments.length > 1 ? (
        <ul className="card-facts__split" aria-label="Split across your paydays">
          {plan.payments.map((p) => (
            <li key={p.date}>
              <strong>{formatCents(p.amount_cents)}</strong> {formatDay(p.date)}
            </li>
          ))}
        </ul>
      ) : null}
    </Card>
  );
}
