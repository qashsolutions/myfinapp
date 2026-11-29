import type { Account } from "../data/db.ts";

/** A bank's long official names ("Plaid Gold Standard 0% Interest Checking") read as the kind of
 * account instead (November 29, 2026); a short name, or one the person chose, stays. */
const LONG_NAME = 20;
const KIND: Record<Account["type"], string> = {
  checking: "Checking",
  savings: "Savings",
  credit_card: "Card",
  cash: "Cash",
};

export function shortAccountName(a: Pick<Account, "label" | "type">): string {
  return a.label.length > LONG_NAME ? KIND[a.type] : a.label;
}
