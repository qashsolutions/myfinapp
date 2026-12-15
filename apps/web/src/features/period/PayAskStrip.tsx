import { Button } from "@stackd/ui";
import { useDb } from "../../data/DbProvider.tsx";
import { ignoreClosed } from "../../data/db.ts";
import { formatCents, formatDay } from "../../lib/format.ts";
import { countPayIn, keepPayWhereItIs, type PayAsk, uncountPay } from "./payAsk.ts";
import type { PeriodSpan } from "./period.ts";

/**
 * Under the answer: pay that landed just before the dates, asked once ("Count it in these
 * dates?"); after a yes, what was moved with Undo. Nothing moves without the person's word.
 */
export function PayAskStrip({ pay, span }: { pay: PayAsk; span: PeriodSpan }) {
  const { db } = useDb();
  const { ask, moved } = pay;
  if (!ask && moved.length === 0) return null;
  return (
    <fieldset className="pay-ask">
      <legend className="sr-only">Pay before your dates</legend>
      {ask ? (
        <>
          <p className="pay-ask__line">
            <strong>
              Pay of {formatCents(ask.amount_cents)} came on {formatDay(ask.date)}.
            </strong>{" "}
            Count it from {formatDay(span.start)}?
          </p>
          <div className="pay-ask__actions">
            <Button
              size="sm"
              onClick={() => void countPayIn(db, ask, span.start).catch(ignoreClosed)}
            >
              Yes, count it
            </Button>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => void keepPayWhereItIs(db, ask).catch(ignoreClosed)}
            >
              No, keep it there
            </Button>
          </div>
        </>
      ) : null}
      {moved.map((e) => (
        <p className="pay-ask__line" key={e.id}>
          Pay from {formatDay(e.date)} counts here.{" "}
          <Button
            size="sm"
            variant="ghost"
            onClick={() => void uncountPay(db, e).catch(ignoreClosed)}
          >
            Undo
          </Button>
        </p>
      ))}
    </fieldset>
  );
}
