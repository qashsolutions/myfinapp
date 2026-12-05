import { type Entry, newId, type StackdDb } from "../../data/db.ts";
import { splitItemize } from "../../engine/bridge.ts";

/**
 * Split one charge by what was bought (owner, December 5, 2026): each item's category is its
 * "person" in `splits.itemize`, so tax and fees spread over the items by the rule and the parts
 * add up to the charge exactly. The charge keeps the share of its own category (or the biggest
 * one); every other category becomes a part pointing back at it, as a hand split does.
 */
export async function itemShares(
  items: Array<{ cents: number; category: string }>,
  chargeCents: number,
  keepCategory: string,
): Promise<{ shares: Map<string, number>; extras: number } | { error: "too_much" | "none" }> {
  const priced = items.filter((i) => i.cents > 0);
  if (!priced.length) return { error: "none" };
  const sum = priced.reduce((s, i) => s + i.cents, 0);
  if (sum > chargeCents) return { error: "too_much" };
  const keep = priced.some((i) => i.category === keepCategory)
    ? keepCategory
    : (priced[0]?.category ?? keepCategory);
  const result = await splitItemize(
    priced.map((i) => ({ cents: i.cents, people: [i.category] })),
    chargeCents - sum,
    keep,
  );
  return {
    shares: new Map(result.parts.map((p) => [p.person, p.cents])),
    extras: chargeCents - sum,
  };
}

/** Writes the split: the charge keeps one category's share; the others become parts. */
export async function splitByCategory(
  db: StackdDb,
  entry: Entry,
  shares: Map<string, number>,
): Promise<number> {
  const keep = shares.has(entry.category_id ?? "")
    ? (entry.category_id as string)
    : ([...shares.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? entry.category_id ?? "");
  const now = new Date().toISOString();
  const parts: Entry[] = [];
  for (const [category, cents] of shares) {
    if (category === keep || cents <= 0) continue;
    const part: Entry = {
      ...entry,
      id: newId(),
      amount_cents: cents,
      category_id: category,
      split_parent_id: entry.id,
      receipt_id: null,
      created_at: now,
      updated_at: now,
    };
    part.fingerprint = undefined;
    delete part.provider_txn_id;
    delete part.pending;
    delete part.reviewed_at;
    delete part.refund_wait;
    parts.push(part);
  }
  await db.transaction("rw", db.entries, async () => {
    await db.entries.update(entry.id, {
      amount_cents: shares.get(keep) ?? entry.amount_cents,
      category_id: keep || entry.category_id,
      updated_at: now,
    });
    if (parts.length) await db.entries.bulkPut(parts);
  });
  return parts.length;
}
