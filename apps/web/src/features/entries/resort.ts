import keywords from "@stackd/rules/keywords";
import { bankText, type StackdDb } from "../../data/db.ts";

/**
 * Sorting what's still unsorted when the keyword table grows (owner, November 29, 2026): rows
 * that arrived before a merchant joined the table stayed unsorted for good. Once per table on
 * this device, imported and linked rows with no category, not a transfer and not a split part, go through the
 * same categoriser as an import (the person's rules first, then the table). A category the
 * person chose is never changed, and a row they clear again stays cleared until the next table.
 */
export const RESORTED_WITH = "categories.resorted_with";

/** FNV-1a over the table as built, so any edit to keywords.yaml is a new table. */
function stamp(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

export const KEYWORDS_STAMP = stamp(JSON.stringify(keywords));

/** The default Debt payoff category (data/defaults.ts): where a card payment lands. */
const DEBT_PAYOFF = "cat-debt-payoff";

/**
 * The ids it changed. Also settles likely transfers already on this device by the new table
 * (November 30, 2026; found linking a real bank): a row the table no longer calls a transfer
 * (Zelle to a person) loses the question and is sorted like any other; a payment to a card that
 * isn't linked is Debt payoff; a row the table now calls a transfer (a card's credit balance
 * refund, money to a brokerage) pairs with its other side when one is recorded, else is asked
 * about once. A row the person sorted or marked is never touched.
 */
export async function resortUnsorted(db: StackdDb): Promise<string[]> {
  if ((await db.settings.get(RESORTED_WITH))?.value === KEYWORDS_STAMP) return [];
  const rows = await db.entries
    .filter(
      (e) =>
        // Rows from a statement or a bank link; an entry typed by hand is the person's own.
        (e.source === "import" || e.source === "linked") &&
        !e.category_id &&
        !e.is_transfer &&
        !e.split_parent_id,
    )
    .toArray();
  type Change = { category_id?: string; hint: boolean | null; pair: boolean };
  const found = new Map<string, Change>();
  if (rows.length > 0) {
    const { loadCategorizer } = await import("../imports/importFlow.ts");
    const categorize = await loadCategorizer(db);
    for (const e of rows) {
      const cat = await categorize(e.raw_description || bankText(e), e.direction);
      const debt = cat.category_id === DEBT_PAYOFF && e.direction === "out";
      if (e.transfer_hint) {
        // Asked about under the old table: settle it only if this table says otherwise.
        if (!cat.is_transfer_hint)
          found.set(e.id, { category_id: cat.category_id ?? undefined, hint: false, pair: false });
        else if (debt) found.set(e.id, { category_id: DEBT_PAYOFF, hint: false, pair: false });
      } else if (cat.is_transfer_hint) {
        found.set(
          e.id,
          debt ? { category_id: DEBT_PAYOFF, hint: null, pair: false } : { hint: true, pair: true },
        );
      } else if (cat.category_id) {
        found.set(e.id, { category_id: cat.category_id, hint: null, pair: false });
      }
    }
  }
  const now = new Date().toISOString();
  // A payment into a card is never income (invariant 107): with no other side, still a transfer.
  const cards = new Set(
    (await db.accounts.toArray()).filter((a) => a.type === "credit_card").map((a) => a.id),
  );
  const { findTransferPartner } = await import("./transfers.ts");
  const partners = new Map<string, string>();
  for (const [id, change] of found) {
    if (!change.pair) continue;
    const entry = rows.find((e) => e.id === id);
    const other = entry ? await findTransferPartner(db, entry) : null;
    if (other && !partners.has(other.id)) {
      partners.set(id, other.id);
      partners.set(other.id, id);
    }
  }
  await db.transaction("rw", db.entries, db.settings, async () => {
    for (const [id, change] of found) {
      // Sorted or marked since this read (by the person or a sync): theirs stands.
      const current = await db.entries.get(id);
      if (!current || current.category_id || current.is_transfer) continue;
      const pair = partners.get(id);
      if (pair) {
        const other = await db.entries.get(pair);
        if (!other || other.is_transfer || other.category_id) continue;
        for (const [self, partner] of [
          [id, pair],
          [pair, id],
        ] as const) {
          const e = await db.entries.get(self);
          if (!e) continue;
          const { transfer_hint: _hint, ...rest } = e;
          await db.entries.put({
            ...rest,
            is_transfer: true,
            transfer_pair_id: partner,
            category_id: null,
            updated_at: now,
          });
        }
        continue;
      }
      if (change.hint === false) {
        const { transfer_hint: _hint, ...rest } = current;
        await db.entries.put({
          ...rest,
          category_id: change.category_id ?? null,
          updated_at: now,
        });
      } else if (
        change.hint === true &&
        current.direction === "in" &&
        cards.has(current.account_id)
      ) {
        await db.entries.update(id, { is_transfer: true, updated_at: now });
      } else if (change.hint === true) {
        await db.entries.update(id, { transfer_hint: true, updated_at: now });
      } else if (change.category_id) {
        await db.entries.update(id, { category_id: change.category_id, updated_at: now });
      }
    }
    await db.settings.put({ key: RESORTED_WITH, value: KEYWORDS_STAMP, updated_at: now });
  });
  return [...found.keys()];
}
