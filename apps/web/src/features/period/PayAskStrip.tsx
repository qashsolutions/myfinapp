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
  return (
    <>
      <PayBefore pay={pay} span={span} />
      <PayAtEnd pay={pay} />
    </>
  );
}

/**
 * Pay on the last days of the dates (December 15, 2026: "paid Dec 15 for Dec 16–31"): asked
 * once to count from the day after; after a yes, what moved with Undo.
 */
function PayAtEnd({ pay }: { pay: PayAsk }) {
  const { db } = useDb();
  const { askOut, movedOut, after } = pay;
  if (!askOut && movedOut.length === 0) return null;
  return (
    <fieldset className="pay-ask">
      <legend className="sr-only">Pay at the end of your dates</legend>
      {askOut ? (
        <>
          <p className="pay-ask__line">
            <strong>
              Pay of {formatCents(askOut.amount_cents)} came on {formatDay(askOut.date)}.
            </strong>{" "}
            Count it from {formatDay(after)}?
          </p>
          <div className="pay-ask__actions">
            <Button
              size="sm"
              onClick={() => void countPayIn(db, askOut, after).catch(ignoreClosed)}
            >
              Yes, count it then
            </Button>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => void keepPayWhereItIs(db, askOut).catch(ignoreClosed)}
            >
              No, keep it here
            </Button>
          </div>
        </>
      ) : null}
      {movedOut.map((e) => (
        <p className="pay-ask__line" key={e.id}>
          Pay from {formatDay(e.date)} counts from {formatDay(after)}.{" "}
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

function PayBefore({ pay, span }: { pay: PayAsk; span: PeriodSpan }) {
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
