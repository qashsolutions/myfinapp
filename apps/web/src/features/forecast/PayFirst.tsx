import { Button, buttonClass } from "@stackd/ui";
import { Link } from "react-router";
import { Word } from "../../app/layout/Word.tsx";
import { useDb } from "../../data/DbProvider.tsx";
import { ignoreClosed } from "../../data/db.ts";
import { formatCents, todayIso } from "../../lib/format.ts";
import { foundPaycheck, paidHow, setAsPay, useMonthlyPay } from "./payLine.ts";
import { useRecurringSuggestions } from "./useRecurring.ts";

/**
 * Pay first (December 1, 2026): while no pay is known, Next 30 days can't say covered or short,
 * so it asks for pay: the paycheck found in the bank in one tap, else Budget. Never "Short".
 */
export function PayFirst() {
  const { db } = useDb();
  const paycheck = foundPaycheck(useRecurringSuggestions(todayIso()));
  const monthly = useMonthlyPay(paycheck);
  return (
    <>
      <Word>Pay?</Word>
      <p>Add your pay to look ahead.</p>
      {paycheck ? (
        <>
          <p className="found__meta">
            Pay found:{" "}
            <strong>
              {monthly !== null
                ? `${formatCents(monthly)} a month`
                : formatCents(paycheck.expected_cents)}
            </strong>{" "}
            · {paidHow(paycheck)}
          </p>
          <Button block onClick={() => void setAsPay(db, paycheck).catch(ignoreClosed)}>
            Use it as my pay
          </Button>
        </>
      ) : (
        <Link to="/budget" className={buttonClass({ variant: "primary", block: true })}>
          Set my pay
        </Link>
      )}
    </>
  );
}
