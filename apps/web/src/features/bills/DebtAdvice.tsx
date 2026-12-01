import { Card } from "@stackd/ui";
import { useLiveQuery } from "dexie-react-hooks";
import { Word } from "../../app/layout/Word.tsx";
import { useDb } from "../../data/DbProvider.tsx";
import { formatCents } from "../../lib/format.ts";
import { aprText } from "./DebtList.tsx";
import { type Advice, debtAdvice } from "./debtAdvice.ts";
import { usePlanDebts } from "./debtPlan.ts";

/** The recommendation lines on Debt payoff, each from the person's own numbers. */
export function DebtAdvice() {
  const { db } = useDb();
  const plan = usePlanDebts();
  const advice = useLiveQuery(
    () => (plan ? debtAdvice(db, plan.debts) : Promise.resolve(undefined)),
    [db, plan],
  );
  if (!advice || advice.length === 0) return null;
  return (
    <Card as="section" aria-labelledby="debt-advice-h">
      <Word>Next</Word>
      <h2 className="sk-card__title" id="debt-advice-h">
        What to do next
      </h2>
      <ul className="debt-advice" aria-label="What to do next">
        {advice.map((a) => (
          <li key={`${a.kind}:${a.label}`}>{adviceText(a)}</li>
        ))}
      </ul>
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
