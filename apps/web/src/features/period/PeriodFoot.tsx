import type { Account, Entry } from "../../data/db.ts";
import { formatDay } from "../../lib/format.ts";
import type { PeriodSpan } from "./period.ts";
import { datesLine, fromAccounts } from "./sources.ts";
import "./period.css";

/** The card's title for each kind of stretch. */
export function periodTitle(kind: PeriodSpan["kind"] | undefined): string {
  return kind === "pay" ? "Since payday" : kind === "own" ? "Your dates" : "This month";
}

/**
 * Where a card's numbers come from and when (owner, December 14, 2026: "the date and the source
 * for each"): the dates counted, through today, and the accounts the entries came from.
 */
export function PeriodFoot({
  span,
  today,
  entries,
  accounts,
  movedPay = [],
}: {
  span: PeriodSpan;
  today: string;
  entries: Entry[] | undefined;
  accounts: Map<string, Account> | undefined;
  /** Days of pay from before the dates the person counted in them. */
  movedPay?: string[];
}) {
  const from = fromAccounts(entries, accounts);
  return (
    <p className="period-foot">
      {datesLine(span.start, span.end, today)}
      {from ? ` ${from}` : ""}
      {movedPay.length > 0
        ? ` Includes pay from ${movedPay.map((d) => formatDay(d)).join(" and ")}.`
        : ""}
    </p>
  );
}
