import type { Account, Entry } from "../../data/db.ts";
import { formatDay } from "../../lib/format.ts";
import { byLabel, compareText } from "../../lib/order.ts";
import type { PeriodSpan } from "./period.ts";
import "./period.css";

/** The card's title for each kind of stretch. */
export function periodTitle(kind: PeriodSpan["kind"] | undefined): string {
  return kind === "pay" ? "Since payday" : kind === "own" ? "Your dates" : "This month";
}

function accountName(a: Account): string {
  return a.last4 ? `${a.label} ••${a.last4}` : a.label;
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
}: {
  span: PeriodSpan;
  today: string;
  entries: Entry[] | undefined;
  accounts: Map<string, Account> | undefined;
}) {
  const through = compareText(span.end, today) < 0 ? span.end : today;
  const names = [...new Set((entries ?? []).map((e) => e.account_id))]
    .map((id) => accounts?.get(id))
    .filter((a): a is Account => Boolean(a))
    .map(accountName)
    .sort(byLabel);
  const from =
    names.length === 0
      ? null
      : names.length === 1
        ? `From ${names[0]}.`
        : `From ${names[0]} and ${names.length - 1} more.`;
  return (
    <p className="period-foot">
      {`${formatDay(span.start)} – ${formatDay(through)}.`}
      {from ? ` ${from}` : ""}
    </p>
  );
}
