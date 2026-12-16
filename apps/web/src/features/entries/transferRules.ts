import type { Entry, StackdDb } from "../../data/db.ts";
import { bankText } from "../../data/db.ts";
import { cardOldDebt, merchantKeys } from "../../engine/bridge.ts";
import { compareText } from "../../lib/order.ts";

/**
 * "Always a transfer" (owner decision, November 29, 2026): money the person moves to their own
 * account at a bank that isn't linked (savings elsewhere) has no other side to pair with, so it
 * counted as spending and a saver read "Over". Asked once (First look's Heads up), then
 * remembered: the merchant keys here (`fingerprint.merchant_key`, invariant 47) are transfers
 * on every past and future row. Synced like other settings.
 */
const TRANSFER_SETTING = "transfer.always";

/** The default Debt payoff category (data/defaults.ts). */
const DEBT_PAYOFF = "cat-debt-payoff";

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
const OWN_CARDS_CHECKED = "transfer.own_cards_checked";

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

/** Payments this device already turned into transfers: the person's undo stands (M8). */
const CARD_PAYOFFS_DONE = "transfer.card_payoffs_done";

/**
 * A card linked after its payments (M8, December 15, 2026): a payment from checking to a card
 * Qash didn't hold counts as Debt payoff, since the card's purchases aren't here. Once the card
 * is held and its purchases arrive, a payment dated on or after the card's first row would count
 * the same money twice, so it becomes a transfer. Payments before that first row still pay for
 * spending Qash never saw and stay Debt payoff. A row the person ticked stands, and so does their
 * undo (each id is changed once). The ids it changed.
 */
export async function settleCardPayoffs(db: StackdDb): Promise<string[]> {
  const cards = (await db.accounts.toArray()).filter((a) => a.type === "credit_card" && a.last4);
  if (!cards.length) return [];
  const firstDay = new Map<string, string>();
  for (const card of cards) {
    const first = await db.entries.where("account_id").equals(card.id).sortBy("date");
    if (first[0]) firstDay.set(card.last4 as string, first[0].date);
  }
  if (!firstDay.size) return [];
  const done = new Set(
    ((await db.settings.get(CARD_PAYOFFS_DONE))?.value as string[] | undefined) ?? [],
  );
  const rows = await db.entries
    .filter(
      (e) =>
        e.direction === "out" &&
        !e.is_transfer &&
        e.category_id === DEBT_PAYOFF &&
        !e.reviewed_at &&
        !e.split_parent_id &&
        !done.has(e.id),
    )
    .toArray();
  const changed: string[] = [];
  for (const e of rows) {
    const text = e.raw_description || bankText(e);
    for (const [four, from] of firstDay)
      if (e.date >= from && paysOwnCard(text, new Set([four]))) {
        changed.push(e.id);
        break;
      }
  }
  if (!changed.length) return [];
  const stamp = new Date().toISOString();
  await db.transaction("rw", db.entries, db.settings, async () => {
    for (const id of changed)
      await db.entries.update(id, { is_transfer: true, category_id: null, updated_at: stamp });
    await db.settings.put({
      key: CARD_PAYOFFS_DONE,
      value: [...done, ...changed],
      updated_at: stamp,
    });
  });
  return changed;
}

/**
 * Old card debt (owner, December 15, 2026; invariant 148): a card held here owed money before its
 * first row, and its purchases since count on the card. A payment into it counts as Paying off
 * cards (Fixed) only for the part above new spending, until that old debt is $0
 * (`credit.old_debt`, from the card's latest bank balance and its posted rows); the rest of the
 * payment stays a transfer. Worked out again each time, so a later balance or a row the person
 * changed moves it. The ids it changed.
 */
export async function settleOldCardDebt(db: StackdDb): Promise<string[]> {
  const cards = (await db.accounts.toArray()).filter((a) => a.type === "credit_card");
  if (!cards.length) return [];
  const anchors = await db.balance_anchors.toArray();
  const want = new Map<string, number>();
  const rows: Entry[] = [];
  for (const card of cards) {
    const own = await db.entries.where("account_id").equals(card.id).toArray();
    rows.push(...own);
    const latest = anchors
      .filter((a) => a.account_id === card.id)
      .sort((a, b) => compareText(b.as_of, a.as_of) || compareText(b.created_at, a.created_at))[0];
    if (!latest) continue;
    const posted = own.filter((e) => !e.pending);
    if (!posted.length) continue;
    // A card's balance is negative when it owes.
    const r = await cardOldDebt(
      latest.as_of,
      -latest.balance_cents,
      posted.map((e) => ({
        id: e.id,
        date: e.date,
        direction: e.direction,
        amount_cents: e.amount_cents,
        payment: e.direction === "in" && e.is_transfer,
      })),
    );
    for (const p of r.payments) want.set(p.id, p.cents);
  }
  const changed = rows.filter((e) => (e.old_debt_cents ?? 0) !== (want.get(e.id) ?? 0));
  if (!changed.length) return [];
  const stamp = new Date().toISOString();
  await db.transaction("rw", db.entries, async () => {
    for (const e of changed)
      await db.entries.update(e.id, { old_debt_cents: want.get(e.id), updated_at: stamp });
  });
  return changed.map((e) => e.id);
}

/** Set once the payments into cards synced before invariant 107 were put right on this device. */
const CARD_PAYMENTS_IN_CHECKED = "transfer.card_payments_in_checked";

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

const OTHER = "cat-other";

/**
 * Money in on a credit card is never income or saving (invariant 143, owner, December 15, 2026).
 * Every such row not settled yet becomes a payment to the card (a transfer) when its words say
 * so, a refund when it is already in a spending category or the card paid that store in the
 * last 180 days (it then nets against what was
 * bought: the store's own category), and otherwise a payment the person is asked to confirm in
 * Check. A row the person sorted or ticked is left alone. The ids it changed.
 */
export async function settleCardIn(db: StackdDb): Promise<string[]> {
  const cards = new Set(
    (await db.accounts.toArray()).filter((a) => a.type === "credit_card").map((a) => a.id),
  );
  if (cards.size === 0) return [];
  const rows = await db.entries
    .filter(
      (e) =>
        e.direction === "in" &&
        cards.has(e.account_id) &&
        !e.card_in &&
        !e.split_parent_id &&
        !e.reviewed_at,
    )
    .toArray();
  if (rows.length === 0) return [];
  const { refundStoreOf } = await import("../money/check.ts");
  const { loadCategorizer } = await import("../imports/importFlow.ts");
  const categorize = await loadCategorizer(db);
  const bought = await db.entries
    .filter((e) => e.direction === "out" && cards.has(e.account_id) && !e.is_transfer)
    .toArray();
  const expense = new Set(
    (await db.categories.toArray()).filter((c) => c.kind === "expense").map((c) => c.id),
  );
  const decided: Array<{ id: string; change: Partial<Entry> }> = [];
  for (const e of rows) {
    if (e.is_transfer) {
      decided.push({ id: e.id, change: { card_in: "payment" } });
      continue;
    }
    // Money in already in a spending category is money back on it: a refund, as it stands.
    if (e.category_id && expense.has(e.category_id)) {
      decided.push({ id: e.id, change: { card_in: "refund" } });
      continue;
    }
    const words =
      e.transfer_hint ||
      (await categorize(e.raw_description || bankText(e), "in")).is_transfer_hint;
    if (words) {
      decided.push({
        id: e.id,
        change: {
          card_in: "payment",
          is_transfer: true,
          category_id: null,
          transfer_hint: undefined,
        },
      });
      continue;
    }
    // The store's charge on this card, one rule with Check's money-in refund (invariant 147).
    const store = refundStoreOf(e, bought);
    decided.push({
      id: e.id,
      change: store
        ? { card_in: "refund", is_transfer: false, category_id: store.category_id ?? OTHER }
        : { card_in: "ask", is_transfer: true, category_id: null, transfer_hint: undefined },
    });
  }
  const stamp = new Date().toISOString();
  await db.transaction("rw", db.entries, async () => {
    for (const d of decided) await db.entries.update(d.id, { ...d.change, updated_at: stamp });
  });
  return decided.filter((d) => d.change.is_transfer !== undefined).map((d) => d.id);
}
