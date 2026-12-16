import { type Category, countDay, type Entry } from "../../data/db.ts";
import type { RuleEntry } from "../../engine/bridge.ts";

/**
 * Saved, not spent (owner decision, November 30, 2026): money out in a save-bucket category
 * (Savings, Investing, Extra on loans, the person's own), except Debt payoff, which pays for
 * what was bought on a card or a loan.
 */
export function countsAsSaved(category: Category | undefined): boolean {
  return category?.bucket === "save" && category.id !== "cat-debt-payoff";
}

/** Where a payment's old card debt counts (data/defaults.ts). */
const CARD_PAYOFF = "cat-card-payoff";

/**
 * How an entry counts (invariant 148): a payment into a card that paid old debt counts as that
 * much money out in Paying off cards; every other entry as it is.
 */
export function countedAs(
  e: Entry,
): Pick<Entry, "amount_cents" | "direction" | "is_transfer" | "category_id"> {
  if (e.is_transfer && e.direction === "in" && (e.old_debt_cents ?? 0) > 0)
    return {
      amount_cents: e.old_debt_cents as number,
      direction: "out",
      is_transfer: false,
      category_id: CARD_PAYOFF,
    };
  return e;
}

/** The shape the cashflow rules take: an entry plus its category's kind. */
export function toRuleEntry(raw: Entry, categories: Map<string, Category>): RuleEntry {
  const e = countedAs(raw);
  const category = e.category_id ? categories.get(e.category_id) : undefined;
  const kind = category?.kind ?? null;
  return {
    id: raw.id,
    date: raw.date,
    amount_cents: e.amount_cents,
    direction: e.direction,
    is_transfer: e.is_transfer,
    category_id: e.category_id,
    category_kind: kind,
    account_id: raw.account_id,
    saved: countsAsSaved(category),
    ...(countDay(raw) !== raw.date ? { count_date: countDay(raw) } : {}),
  };
}
