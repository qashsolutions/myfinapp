import { Button, Card } from "@stackd/ui";
import { useLiveQuery } from "dexie-react-hooks";
import { useState } from "react";
import { Word } from "../../app/layout/Word.tsx";
import { useDb } from "../../data/DbProvider.tsx";
import { ignoreClosed } from "../../data/db.ts";
import { formatCents, formatMonth, todayIso } from "../../lib/format.ts";
import { aprText } from "./DebtList.tsx";
import { type Advice, debtAdvice } from "./debtAdvice.ts";
import { NOT_NOW_KEY, useDebtMove } from "./debtMove.ts";
import { usePlanDebts } from "./debtPlan.ts";
import { MoveSheet } from "./MoveSheet.tsx";
import { useTopSpending } from "./useTopSpending.ts";

/** The recommendation lines on Debt payoff, each from the person's own numbers. */
export function DebtAdvice() {
  const { db } = useDb();
  const plan = usePlanDebts();
  const advice = useLiveQuery(
    () => (plan ? debtAdvice(db, plan.debts) : Promise.resolve(undefined)),
    [db, plan],
  );
  const move = useDebtMove(todayIso());
  const top = useTopSpending();
  const [moving, setMoving] = useState(false);
  const owes = (plan?.debts ?? []).some((d) => d.balance_cents > 0);
  if (!owes && (!advice || advice.length === 0)) return null;
  return (
    <Card as="section" aria-labelledby="debt-advice-h">
      <Word>Next</Word>
      <h2 className="sk-card__title" id="debt-advice-h">
        What to do next
      </h2>
      {move ? (
        <fieldset className="debt-move" aria-label="Put it on a debt">
          <p>
            <strong>
              {move.category} ran {formatCents(move.amount_cents)} over your{" "}
              {move.source === "plan" ? "plan" : "usual"} in{" "}
              {formatMonth(`${move.month}-01`).split(" ")[0]}.
            </strong>{" "}
            On {move.label}: {move.months_sooner} {move.months_sooner === 1 ? "month" : "months"}{" "}
            sooner, {formatCents(move.interest_saved_cents)} less interest.
          </p>
          <div className="install-actions">
            <Button size="sm" onClick={() => setMoving(true)}>
              Try it
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() =>
                void db.settings
                  .put({
                    key: NOT_NOW_KEY(move.month),
                    value: true,
                    updated_at: new Date().toISOString(),
                  })
                  .catch(ignoreClosed)
              }
            >
              Not now
            </Button>
          </div>
        </fieldset>
      ) : null}
      <ul className="debt-advice" aria-label="What to do next">
        {(advice ?? []).map((a) => (
          <li key={`${a.kind}:${a.label}`}>{adviceText(a)}</li>
        ))}
      </ul>
      {owes ? (
        <Button variant="secondary" size="sm" onClick={() => setMoving(true)}>
          Plan a move
        </Button>
      ) : null}
      <MoveSheet
        open={moving}
        onClose={() => setMoving(false)}
        suggestion={
          move
            ? {
                category_id: move.category_id,
                amount_cents: move.amount_cents,
                why: move.source === "plan" ? "over plan" : "over usual",
              }
            : null
        }
        topCategories={top}
      />
    </Card>
  );
}

export function adviceText(a: Advice): string {
  switch (a.kind) {
    case "first":
      return a.order === "snowball"
        ? `Pay ${a.label} first: the smallest balance.`
        : `Pay ${a.label} first: ${aprText(a.apr_bps)}, the highest.`;
    case "short":
      return `${a.label}: ${formatCents(a.pay_cents)} doesn't cover ${formatCents(a.interest_cents)} interest.`;
    case "barely":
      return `${a.label}: ${formatCents(a.pay_cents)} barely covers ${formatCents(a.interest_cents)} interest.`;
  }
}
