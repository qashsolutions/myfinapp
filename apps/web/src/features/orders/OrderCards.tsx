import { Button, Card, List, ListRow } from "@stackd/ui";
import { useState } from "react";
import { useNavigate } from "react-router";
import { Word } from "../../app/layout/Word.tsx";
import { useDb } from "../../data/DbProvider.tsx";
import { formatCents, formatDay } from "../../lib/format.ts";
import { saveSetting } from "../bills/debtPlan.ts";
import {
  CHARGE_CHECKS_KEY,
  type OrderInsights,
  REFUNDS_OK_KEY,
  WHERE_DAYS,
} from "./useOrderInsights.ts";

const SHOWN = 5;
const pct = (bps: number) => `${Math.round(bps / 100)}%`;

/**
 * The four cards on Store orders (December 8, 2026): where Amazon money went by item, charges no
 * order explains, returns with no refund yet, and things bought again. Each is hidden when it
 * has nothing to say.
 */
export function OrderCards({ insights }: { insights: OrderInsights }) {
  const { db } = useDb();
  const navigate = useNavigate();
  const [howTo, setHowTo] = useState(false);
  const { where, noOrder, notMine, refunds, repeats } = insights;

  const check = async (id: string, verdict: "mine" | "not_mine" | null) => {
    const had = ((await db.settings.get(CHARGE_CHECKS_KEY))?.value ?? {}) as Record<string, string>;
    const next = { ...had };
    if (verdict) next[id] = verdict;
    else delete next[id];
    await saveSetting(db, CHARGE_CHECKS_KEY, next);
    if (verdict === "not_mine") setHowTo(true);
  };
  const refundOk = async (orderId: string) => {
    const had = ((await db.settings.get(REFUNDS_OK_KEY))?.value ?? []) as string[];
    await saveSetting(db, REFUNDS_OK_KEY, [...new Set([...had, orderId])]);
  };

  return (
    <>
      {refunds.length > 0 ? (
        <Card as="div" role="group" aria-label="Refunds to check">
          <Word>Late</Word>
          <p>Returned, but no refund in your bank.</p>
          {refunds.map(({ order, days }) => (
            <div key={order.id} className="orders__row">
              <p>
                <strong>{order.items[0]?.name ?? "An order"}</strong>
              </p>
              <p className="auth__hint">
                {formatCents(order.total_cents)} · ordered {formatDay(order.ordered_on)} · {days}{" "}
                days waiting
              </p>
              <div className="install-actions">
                {order.entry_id ? (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => navigate(`/entries/${order.entry_id}`)}
                  >
                    See the charge
                  </Button>
                ) : null}
                <Button size="sm" variant="ghost" onClick={() => void refundOk(order.id)}>
                  Got it
                </Button>
              </div>
            </div>
          ))}
        </Card>
      ) : null}

      {noOrder.length > 0 || notMine.length > 0 ? (
        <Card as="div" role="group" aria-label="Charges with no order">
          <Word>Review</Word>
          <p>Amazon charges with no order we read.</p>
          <p className="auth__hint">Prime, Kindle, or not yours?</p>
          {noOrder.map((e) => (
            <div key={e.id} className="orders__row">
              <p>
                <strong>{formatCents(e.amount_cents)}</strong> · {formatDay(e.date)}
              </p>
              <div className="install-actions">
                <Button size="sm" onClick={() => void check(e.id, "mine")}>
                  Mine
                </Button>
                <Button size="sm" variant="secondary" onClick={() => void check(e.id, "not_mine")}>
                  Not mine
                </Button>
              </div>
            </div>
          ))}
          {notMine.length > 0 ? (
            <div className="orders__row" role={howTo ? "status" : undefined}>
              <p>
                <strong>Not yours?</strong> Call the number on your card. Ask them to dispute it.
              </p>
              {notMine.map((e) => (
                <div key={e.id} className="install-actions">
                  <span>
                    {formatCents(e.amount_cents)} · {formatDay(e.date)}
                  </span>
                  <Button size="sm" variant="ghost" onClick={() => void check(e.id, "mine")}>
                    Mine after all
                  </Button>
                </div>
              ))}
            </div>
          ) : null}
        </Card>
      ) : null}

      {where.total_cents > 0 ? (
        <Card as="div" role="group" aria-label="Where your Amazon money went">
          <Word>Sorted</Word>
          <p>
            {formatCents(where.total_cents)} at Amazon, last {WHERE_DAYS} days.
          </p>
          <List aria-label="By category">
            {where.rows.slice(0, SHOWN).map((r) => (
              <ListRow key={r.category_id} label={r.name} value={formatCents(r.cents)} />
            ))}
            {where.unsorted_cents > 0 ? (
              <ListRow label="Not sorted yet" value={formatCents(where.unsorted_cents)} />
            ) : null}
          </List>
          {where.unsorted_cents > 0 ? (
            <p className="auth__hint">Open order details on Amazon to sort more.</p>
          ) : null}
        </Card>
      ) : null}

      {repeats.length > 0 ? (
        <Card as="div" role="group" aria-label="Things you buy again">
          <Word>Again</Word>
          <p>Things you bought again this year.</p>
          <List aria-label="Bought again">
            {repeats.map((r) => (
              <ListRow
                key={r.name}
                label={r.name}
                sublabel={`${r.count} times${r.priced ? ` · ${formatCents(r.spent_cents)}` : ""}${
                  r.rose && r.rise_bps !== null ? ` · price up ${pct(r.rise_bps)}` : ""
                }`}
              />
            ))}
          </List>
        </Card>
      ) : null}
    </>
  );
}
