import { addDays, iso, parseDate } from "@stackd/rules/dates";
import type { Account, BalanceAnchor, Entry } from "../../data/db.ts";
import { formatDay } from "../../lib/format.ts";
import { byLabel, compareText } from "../../lib/order.ts";
import type { HomeCardId } from "../home/homeLayout.ts";
import { calendarMonth } from "./period.ts";

/**
 * Where a card's numbers come from and when (owner, December 14, 2026: "the source and date
 * footer on every card, grey, so it's not in the face"). Short sentences only (plain words).
 */
export function accountName(a: Account): string {
  return a.last4 ? `${a.label} ••${a.last4}` : a.label;
}

/** Bank accounts before cards and loans, so a checking account is named first. */
const TYPE_ORDER: readonly Account["type"][] = ["checking", "savings", "cash", "credit_card"];

/**
 * "From Chase ••7560." / "From Chase ••7560 and Marriott ••5485." / three names, then "and N
 * more." (owner, December 14, 2026: the connected checking account must show by name).
 */
export function fromAccounts(
  entries: readonly Entry[] | undefined,
  accounts: Map<string, Account> | undefined,
): string | null {
  const list = [...new Set((entries ?? []).map((e) => e.account_id))]
    .map((id) => accounts?.get(id))
    .filter((a): a is Account => Boolean(a))
    .sort((a, b) => {
      const at = TYPE_ORDER.indexOf(a.type);
      const bt = TYPE_ORDER.indexOf(b.type);
      return at === bt
        ? byLabel(accountName(a), accountName(b))
        : (at < 0 ? 99 : at) - (bt < 0 ? 99 : bt);
    })
    .map(accountName);
  if (list.length === 0) return null;
  if (list.length <= 3) {
    const last = list[list.length - 1];
    return list.length === 1
      ? `From ${last}.`
      : `From ${list.slice(0, -1).join(", ")} and ${last}.`;
  }
  return `From ${list.slice(0, 3).join(", ")} and ${list.length - 3} more.`;
}

/** "Dec 1 – Dec 14." counted through today at most. */
export function datesLine(start: string, end: string, today: string): string {
  const through = compareText(end, today) < 0 ? end : today;
  return `${formatDay(start)} – ${formatDay(through)}.`;
}

export interface SourceFacts {
  today: string;
  month: { start: string; end: string } | null;
  monthEntries: readonly Entry[] | undefined;
  recent: readonly Entry[] | undefined;
  accounts: Map<string, Account> | undefined;
  forecastAccount: Account | null;
  anchor: BalanceAnchor | null;
}

const join = (...parts: Array<string | null>) => parts.filter(Boolean).join(" ") || null;

/** One Home card's source line; null for a card with no numbers of its own. */
export function homeCardSource(id: HomeCardId, f: SourceFacts): string | null {
  const asOf = `As of ${formatDay(f.today)}.`;
  const month = f.month ? datesLine(f.month.start, f.month.end, f.today) : null;
  const fromMonth = fromAccounts(f.monthEntries, f.accounts);
  switch (id) {
    case "recent":
    case "inbox":
    case "refunds": {
      const newest = [...(f.recent ?? [])].sort((a, b) => compareText(b.date, a.date))[0];
      return join(
        newest ? `Newest ${formatDay(newest.date)}.` : asOf,
        fromAccounts(f.recent, f.accounts),
      );
    }
    case "flow":
    case "where":
    case "budget":
    case "watch":
      return join(month, fromMonth);
    case "month_review": {
      if (!f.month) return null;
      const last = calendarMonth(iso(addDays(parseDate(f.month.start), -1)));
      return datesLine(last.start, last.end, f.today);
    }
    case "covered":
    case "next30":
    case "glance":
      return f.anchor && f.forecastAccount
        ? `Balance from ${accountName(f.forecastAccount)}, ${formatDay(f.anchor.as_of)}. An estimate.`
        : "An estimate from your history.";
    case "sub_check":
      return join("From your confirmed bills.", asOf);
    case "found":
      return join("Found in your bank history.", asOf);
    case "paycheck":
      return join("From your pay deposits.", asOf);
    case "worth":
      return join("From your accounts and debts.", asOf);
    case "debt_free":
      return join("From your debts list.", asOf);
    case "credit":
      return join("From your cards.", asOf);
    case "owed":
      return join("From your split groups.", asOf);
    case "challenge":
      return join("From your challenge.", asOf);
    case "priorities":
    case "aside":
    case "streak":
    case "checkin":
      return join("From your jars and entries.", asOf);
    case "move":
      return join("From your entries.", asOf);
    default:
      return null;
  }
}
