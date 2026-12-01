/**
 * Category review (owner sign-off October 19, 2026, item 9): what isn't sorted yet, one at a
 * time. Sorting can remember the choice as a category rule (the same rule "Always put X in Y"
 * writes), matched on the bank's text so a renamed entry still matches future imports.
 */

import { recordDeletion } from "../../data/backup/snapshot.ts";
import { type Entry, newId, type StackdDb } from "../../data/db.ts";
import { cleanDescription, matchesRule } from "../../engine/bridge.ts";
import { compareText } from "../../lib/order.ts";

/**
 * Whether an entry waits for a category: none yet, not a transfer, counted, not a split part.
 * Every "N to sort" count uses this, so it always matches the queue it opens.
 */
export function needsSorting(e: Entry): boolean {
  return e.category_id === null && !e.is_transfer && !e.not_counted && !e.split_parent_id;
}

/** Entries waiting for a category (`needsSorting`). Newest first. */
export async function toReview(db: StackdDb): Promise<Entry[]> {
  const rows = await db.entries.filter(needsSorting).toArray();
  return rows.sort((a, b) => compareText(b.date, a.date) || compareText(a.id, b.id));
}

/** The text a rule matches on: the bank's text when there is one, else the name. */
export function ruleText(entry: Entry): string {
  return (entry.clean_description || entry.merchant).trim();
}

/** The other unsorted entries the rule made from this one matches (as the categorizer reads
 * it: a whole word, in the cleaned text or its merchant key; invariant 50), same direction. */
export async function alikeIds(db: StackdDb, entry: Entry): Promise<string[]> {
  const match = ruleText(entry);
  if (!(await cleanDescription(match))) return [];
  const out: string[] = [];
  for (const row of await toReview(db)) {
    if (row.id === entry.id || row.direction !== entry.direction) continue;
    if (await matchesRule(ruleText(row), match)) out.push(row.id);
  }
  return out;
}

/** Marks one entry, or it and every unsorted entry like it, as not counted. Transfers go
 * through `entries/transfers.markTransfers`, which pairs the other side. */
export async function markAll(
  db: StackdDb,
  entry: Entry,
  change: { not_counted: true },
  all: boolean,
  now: Date = new Date(),
): Promise<string[]> {
  const ids = [entry.id, ...(all ? await alikeIds(db, entry) : [])];
  await db.entries
    .where("id")
    .anyOf(ids)
    .modify({ ...change, updated_at: now.toISOString() });
  return ids;
}

/**
 * Sorts one entry; with `remember`, also every unsorted entry like it, and future imports.
 * Returns what changed so it can be undone.
 */
export async function sortEntry(
  db: StackdDb,
  entry: Entry,
  categoryId: string,
  remember: boolean,
  now: Date = new Date(),
): Promise<{ ids: string[]; ruleId: string | null }> {
  const stamp = now.toISOString();
  const ids = [entry.id];
  let ruleId: string | null = null;
  if (remember) {
    const match = ruleText(entry);
    if (await cleanDescription(match)) {
      ids.push(...(await alikeIds(db, entry)));
      ruleId = newId();
      await db.merchant_rules.put({
        id: ruleId,
        match,
        category_id: categoryId,
        created_at: stamp,
      });
    }
  }
  await db.entries.where("id").anyOf(ids).modify({ category_id: categoryId, updated_at: stamp });
  return { ids, ruleId };
}

/** Puts entries back to unsorted and forgets the rule a sort made. */
export async function unsort(
  db: StackdDb,
  done: { ids: string[]; ruleId: string | null },
): Promise<void> {
  await db.entries.where("id").anyOf(done.ids).modify({ category_id: null });
  if (done.ruleId) {
    await db.merchant_rules.delete(done.ruleId);
    await recordDeletion(db, "merchant_rules", [done.ruleId]);
  }
}

/** The merchant a row belongs to for ordering only: its rule text, upper case. */
function merchantOf(e: Entry): string {
  return ruleText(e).toUpperCase();
}

/**
 * The queue with the merchant that has the most rows first, then newest first inside it, so one
 * answer sorts the most (owner, November 30, 2026). Ordering only: nothing is decided here.
 */
export function byMerchantSize(rows: Entry[]): Entry[] {
  const count = new Map<string, number>();
  for (const e of rows) count.set(merchantOf(e), (count.get(merchantOf(e)) ?? 0) + 1);
  return [...rows].sort(
    (a, b) =>
      (count.get(merchantOf(b)) ?? 0) - (count.get(merchantOf(a)) ?? 0) ||
      compareText(merchantOf(a), merchantOf(b)) ||
      compareText(b.date, a.date) ||
      compareText(a.id, b.id),
  );
}

/** The category the person gave this merchant's latest sorted row, if any. */
export async function lastPick(db: StackdDb, entry: Entry): Promise<string | null> {
  const key = merchantOf(entry);
  const sorted = await db.entries
    .filter(
      (e) =>
        e.id !== entry.id &&
        e.direction === entry.direction &&
        e.category_id !== null &&
        !e.is_transfer &&
        merchantOf(e) === key,
    )
    .toArray();
  sorted.sort((a, b) => compareText(b.date, a.date) || compareText(a.id, b.id));
  return sorted[0]?.category_id ?? null;
}
