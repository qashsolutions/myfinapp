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

/** The shape the cashflow rules take: an entry plus its category's kind. */
export function toRuleEntry(e: Entry, categories: Map<string, Category>): RuleEntry {
  const category = e.category_id ? categories.get(e.category_id) : undefined;
  const kind = category?.kind ?? null;
  return {
    id: e.id,
    date: e.date,
    amount_cents: e.amount_cents,
    direction: e.direction,
    is_transfer: e.is_transfer,
    category_id: e.category_id,
    category_kind: kind,
    account_id: e.account_id,
    saved: countsAsSaved(category),
    ...(countDay(e) !== e.date ? { count_date: countDay(e) } : {}),
  };
}
