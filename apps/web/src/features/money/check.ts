import { type Entry, newId, type StackdDb } from "../../data/db.ts";
import { tidyName } from "../../lib/tidyName.ts";
import { ruleText } from "../review/review.ts";

/**
 * Check (owner decision, November 30, 2026: "ask a user to make corrections" on the rows that
 * change a month most). Three kinds, each asked once:
 * - invest: money out sorted into Investing. Saved (keep) or Spent (Other, and a rule so the
 *   merchant's future rows go there too). Asked once per merchant.
 * - card: a payment to a card Qash can't see (Debt payoff). Spent, with Link <name> beside it,
 *   since linking that card is what shows the real spending. Asked once per merchant.
 * - refund: money back from a card, paired as a transfer. Income (counted in In) or Not income
 *   (stays a transfer). Asked once per row.
 * The answers live in `settings` `money.checked` (key → choice), synced like other settings.
 */
export const CHECKED = "money.checked";

export type CheckKind = "invest" | "card" | "refund";
export type CheckChoice = "saved" | "spent" | "income" | "not_income";

export interface CheckRow {
  key: string;
  kind: CheckKind;
  entry: Entry;
  label: string;
  /** The choices offered, the first one the default. */
  choices: CheckChoice[];
}

export const CHOICE_LABEL: Record<CheckChoice, string> = {
  saved: "Saved",
  spent: "Spent",
  income: "Income",
  not_income: "Not income",
};

const INVESTING = "cat-investing";
const DEBT_PAYOFF = "cat-debt-payoff";
const OTHER = "cat-other";
const REFUND = "cat-refund";

function keyFor(kind: CheckKind, e: Entry): string {
  return kind === "refund" ? `refund:${e.id}` : `${kind}:${ruleText(e).toUpperCase()}`;
}

/** The month's rows to check, newest first, one per merchant for invest and card. */
export function checkRows(
  entries: Entry[],
  cardAccounts: Set<string>,
  byId: Map<string, Entry>,
  answered: Record<string, CheckChoice>,
): CheckRow[] {
  const out: CheckRow[] = [];
  const seen = new Set<string>();
  const sorted = [...entries].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  for (const e of sorted) {
    if (e.split_parent_id || e.not_counted) continue;
    let kind: CheckKind | null = null;
    if (e.direction === "out" && !e.is_transfer && e.category_id === INVESTING) kind = "invest";
    else if (e.direction === "out" && !e.is_transfer && e.category_id === DEBT_PAYOFF)
      kind = "card";
    else if (e.direction === "in" && e.is_transfer && e.transfer_pair_id) {
      const other = byId.get(e.transfer_pair_id);
      if (other && other.direction === "out" && cardAccounts.has(other.account_id)) kind = "refund";
    }
    if (!kind) continue;
    const key = keyFor(kind, e);
    if (answered[key] || seen.has(key)) continue;
    seen.add(key);
    const name = tidyName(e.merchant);
    out.push({
      key,
      kind,
      entry: e,
      label: kind === "refund" ? "Money back from a card" : name,
      choices:
        kind === "invest"
          ? ["saved", "spent"]
          : kind === "card"
            ? ["spent"]
            : ["income", "not_income"],
    });
  }
  return out;
}

/** Applies one answer and remembers it. */
export async function applyCheck(
  db: StackdDb,
  row: CheckRow,
  choice: CheckChoice,
  now: Date = new Date(),
): Promise<void> {
  const stamp = now.toISOString();
  await db.transaction("rw", db.entries, db.merchant_rules, db.settings, async () => {
    if (row.kind === "invest" && choice === "spent") {
      // Every row of this merchant in Investing moves to Other, and future ones follow.
      const match = ruleText(row.entry);
      const same = await db.entries
        .filter(
          (e) =>
            e.category_id === INVESTING &&
            e.direction === "out" &&
            ruleText(e).toUpperCase() === match.toUpperCase(),
        )
        .primaryKeys();
      await db.entries.where("id").anyOf(same).modify({ category_id: OTHER, updated_at: stamp });
      await db.merchant_rules.put({ id: newId(), match, category_id: OTHER, created_at: stamp });
    }
    if (row.kind === "refund" && choice === "income") {
      // Counted in In as a refund; the card's side stays out of the month on its own.
      const pair = row.entry.transfer_pair_id;
      await db.entries.update(row.entry.id, {
        is_transfer: false,
        transfer_pair_id: null,
        category_id: REFUND,
        updated_at: stamp,
      });
      if (pair) await db.entries.update(pair, { transfer_pair_id: null, updated_at: stamp });
    }
    const current = ((await db.settings.get(CHECKED))?.value ?? {}) as Record<string, CheckChoice>;
    await db.settings.put({
      key: CHECKED,
      value: { ...current, [row.key]: choice },
      updated_at: stamp,
    });
  });
}
