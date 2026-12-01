import type { MonthTotals } from "../../engine/bridge.ts";
import { formatCents, formatMonth } from "../../lib/format.ts";
import { KeptStat } from "./KeptStat.tsx";
import { keptOf, spentOf } from "./kept.ts";
import { SavedLine } from "./SavedLine.tsx";

/** In · Spent · Kept, then what was saved and left (mockup F3Money; saved, not spent: November 30, 2026). */
export function MoneySummary({
  totals,
  previous,
  delta,
  previousStart,
  previousPartial = false,
  previousThrough = null,
  transferNote,
}: {
  totals: MonthTotals | null;
  previous: MonthTotals | null;
  delta: number | null;
  previousStart: string | null;
  /** The month before is only partly here (invariant 51): said plainly, never compared. */
  previousPartial?: boolean;
  /** The month before's compared days end here while this month is going (Nov 1–5). */
  previousThrough?: string | null;
  transferNote: string | null;
}) {
  const kept = totals ? keptOf(totals) : 0;
  return (
    <>
      <fieldset className="stats">
        <legend className="sr-only">This month</legend>
        <div className="stat">
          <span className="stat__l">In</span>
          <span className="stat__n stat__n--good">{formatCents(totals?.in_cents ?? 0, "in")}</span>
        </div>
        <div className="stat">
          <span className="stat__l">Spent</span>
          <span className="stat__n stat__n--out">
            {formatCents(totals ? spentOf(totals) : 0, "out")}
          </span>
        </div>
        <KeptStat net={kept} />
      </fieldset>
      {totals ? <SavedLine totals={totals} /> : null}
      <p className="compare">
        {previous &&
        previousStart &&
        // The same days so far may hold nothing yet (Nov 1–1); still compared (December 1, 2026).
        (previous.count > 0 || previousThrough) &&
        delta !== null ? (
          <>
            vs {formatMonth(previousStart).split(" ")[0]}
            {previousThrough ? ` 1–${Number(previousThrough.slice(8, 10))}` : ""}: you kept{" "}
            <strong className={delta >= 0 ? "good" : "bad"}>
              {formatCents(Math.abs(delta))} {delta >= 0 ? "more" : "less"}
            </strong>
          </>
        ) : previousPartial ? (
          <>First full month here, nothing to compare yet</>
        ) : previousStart ? (
          <>No entries in {formatMonth(previousStart).split(" ")[0]} to compare</>
        ) : null}
      </p>
      {/* Its own line: one idea a line (round 8, November 30, 2026). */}
      {transferNote ? <p className="compare">{transferNote}</p> : null}
    </>
  );
}
