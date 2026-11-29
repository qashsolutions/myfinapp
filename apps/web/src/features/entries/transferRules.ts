import type { Entry, StackdDb } from "../../data/db.ts";
import { bankText } from "../../data/db.ts";
import { merchantKeys } from "../../engine/bridge.ts";

/**
 * "Always a transfer" (owner decision, November 29, 2026): money the person moves to their own
 * account at a bank that isn't linked (savings elsewhere) has no other side to pair with, so it
 * counted as spending and a saver read "Over". Asked once (First look's Heads up), then
 * remembered: the merchant keys here (`fingerprint.merchant_key`, invariant 47) are transfers
 * on every past and future row. Synced like other settings.
 */
export const TRANSFER_SETTING = "transfer.always";

function keysOf(value: unknown): Set<string> {
  return new Set(Array.isArray(value) ? (value as string[]) : []);
}

export async function readTransferKeys(db: StackdDb): Promise<Set<string>> {
  return keysOf((await db.settings.get(TRANSFER_SETTING))?.value);
}

/** The person's entries whose bank text has this merchant key, money out. */
async function rowsFor(db: StackdDb, key: string): Promise<Entry[]> {
  const out = await db.entries.filter((e) => e.direction === "out").toArray();
  const keys = await merchantKeys(out.map(bankText));
  return out.filter((e) => keys.get(bankText(e)) === key);
}

/** Marks every row like this a transfer and remembers it for future ones; the ids it changed,
 * for Undo. */
export async function alwaysTransfer(db: StackdDb, key: string): Promise<string[]> {
  const rows = (await rowsFor(db, key)).filter((e) => !e.is_transfer);
  const stamp = new Date().toISOString();
  await db.transaction("rw", db.entries, db.settings, async () => {
    const keys = keysOf((await db.settings.get(TRANSFER_SETTING))?.value);
    keys.add(key);
    await db.settings.put({ key: TRANSFER_SETTING, value: [...keys].sort(), updated_at: stamp });
    for (const e of rows)
      await db.entries.update(e.id, {
        is_transfer: true,
        transfer_pair_id: null,
        updated_at: stamp,
      });
  });
  return rows.map((e) => e.id);
}

/** Undo: forget the key and count those rows again. */
export async function undoAlwaysTransfer(db: StackdDb, key: string, ids: string[]): Promise<void> {
  const stamp = new Date().toISOString();
  await db.transaction("rw", db.entries, db.settings, async () => {
    const keys = keysOf((await db.settings.get(TRANSFER_SETTING))?.value);
    keys.delete(key);
    await db.settings.put({ key: TRANSFER_SETTING, value: [...keys].sort(), updated_at: stamp });
    for (const id of ids) await db.entries.update(id, { is_transfer: false, updated_at: stamp });
  });
}

/**
 * Paying your own card (invariant 105, November 29, 2026): money out whose words say transfer
 * ("CREDIT CARD 3333 PAYMENT") and name the last four of one of the person's own cards is
 * moving money, not spending. The card's side often never shows a matching payment, so the
 * pairing can't catch it; the last four can. Whole digits only: 3333 never matches 33334.
 */
export function paysOwnCard(text: string, cardLast4: ReadonlySet<string>): boolean {
  for (const four of cardLast4)
    if (new RegExp(`(^|[^0-9])${four}([^0-9]|$)`).test(text)) return true;
  return false;
}

/** The last four of the person's cards, leaving out the account the money left from. */
export async function ownCardLast4(db: StackdDb, except?: string): Promise<Set<string>> {
  const cards = (await db.accounts.toArray()).filter(
    (a) => a.type === "credit_card" && a.last4 && a.id !== except,
  );
  return new Set(cards.map((a) => a.last4 as string));
}

/** Set once the rows synced before invariant 105 were put right on this device. */
export const OWN_CARDS_CHECKED = "transfer.own_cards_checked";

/**
 * Puts right, once, rows synced before invariant 105: money out, not sorted by the person, not
 * already a transfer, whose words the rules call a transfer and that name one of their own cards.
 * A person's later undo stands: this never runs twice. The ids it changed.
 */
export async function markOwnCardPayments(db: StackdDb): Promise<string[]> {
  if (await db.settings.get(OWN_CARDS_CHECKED)) return [];
  const { loadCategorizer } = await import("../imports/importFlow.ts");
  const categorize = await loadCategorizer(db);
  const rows = await db.entries
    .filter((e) => e.direction === "out" && !e.is_transfer && !e.category_id && !e.split_parent_id)
    .toArray();
  const changed: string[] = [];
  for (const e of rows) {
    const text = e.raw_description || bankText(e);
    if (!paysOwnCard(text, await ownCardLast4(db, e.account_id))) continue;
    if ((await categorize(text, "out")).is_transfer_hint) changed.push(e.id);
  }
  const stamp = new Date().toISOString();
  await db.transaction("rw", db.entries, db.settings, async () => {
    for (const id of changed)
      await db.entries.update(id, {
        is_transfer: true,
        transfer_pair_id: null,
        transfer_hint: undefined,
        updated_at: stamp,
      });
    await db.settings.put({ key: OWN_CARDS_CHECKED, value: true, updated_at: stamp });
  });
  return changed;
}

/** Set once the payments into cards synced before invariant 107 were put right on this device. */
export const CARD_PAYMENTS_IN_CHECKED = "transfer.card_payments_in_checked";

/**
 * Payments into a card (invariant 107, November 29, 2026): money in on a credit card whose words
 * the rules call a transfer ("PAYMENT THANK YOU") is the card being paid, never income, even when
 * the account it was paid from isn't linked. Puts right, once, the rows synced before; never a
 * row the person sorted, and their undo stands. The ids it changed.
 */
export async function markCardPaymentsIn(db: StackdDb): Promise<string[]> {
  if (await db.settings.get(CARD_PAYMENTS_IN_CHECKED)) return [];
  const cards = new Set(
    (await db.accounts.toArray()).filter((a) => a.type === "credit_card").map((a) => a.id),
  );
  const rows = await db.entries
    .filter(
      (e) =>
        e.direction === "in" &&
        cards.has(e.account_id) &&
        !e.is_transfer &&
        !e.category_id &&
        !e.split_parent_id,
    )
    .toArray();
  const changed: string[] = [];
  if (rows.length > 0) {
    const { loadCategorizer } = await import("../imports/importFlow.ts");
    const categorize = await loadCategorizer(db);
    for (const e of rows)
      if ((await categorize(e.raw_description || bankText(e), "in")).is_transfer_hint)
        changed.push(e.id);
  }
  const stamp = new Date().toISOString();
  await db.transaction("rw", db.entries, db.settings, async () => {
    for (const id of changed)
      await db.entries.update(id, {
        is_transfer: true,
        transfer_pair_id: null,
        transfer_hint: undefined,
        updated_at: stamp,
      });
    await db.settings.put({ key: CARD_PAYMENTS_IN_CHECKED, value: true, updated_at: stamp });
  });
  return changed;
}
