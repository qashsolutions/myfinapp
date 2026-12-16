/**
 * Linked sync (chunk 3.3; docs/security/linking.md). The device asks the server for changes
 * since its cursor; the server passes the provider's rows through and keeps nothing. Here they
 * go through the same rules as an uploaded statement: masked description, `fingerprint.row`,
 * the shared categoriser, and `cashflow.match_transfers` for transfer-looking rows. Nothing
 * counts twice:
 *
 * - a row seen before (same provider id) is updated in place; removed rows are deleted;
 * - a row whose fingerprint or (date, amount, direction) matches an uploaded entry in the same
 *   account adopts that entry instead of adding a new one;
 * - a posted row replaces its pending version (the provider removes the pending id).
 *
 * Entries made here have fixed ids (`lnk-<provider id>`), so two devices that both sync merge
 * through the encrypted backup without doubles. The cursor lives in `settings` and travels with
 * the entries it describes. Rule calls run first; every write lands in one Dexie transaction.
 */

import type { components } from "@stackd/api-client";
import { type ApiFailure, clientFor, failureOf } from "../../data/api.ts";
import { recordDeletion } from "../../data/backup/snapshot.ts";
import type {
  Account,
  BalanceAnchor,
  CardDetail,
  CardDueDate,
  Debt,
  Direction,
  Entry,
  StackdDb,
} from "../../data/db.ts";
import { deleteReceiptsOf } from "../../data/receipts.ts";
import { cardCarried, engine, matchTransfers, type RuleEntry } from "../../engine/bridge.ts";
import { maskNumbers } from "../../importers/masking.ts";
import { addDaysIso } from "../../lib/dates.ts";
import { todayIso } from "../../lib/format.ts";
import { compareText } from "../../lib/order.ts";
import { savedNames } from "../entries/entryActions.ts";
import { applySplitRules } from "../entries/splitRules.ts";
import { splitTree } from "../entries/splits.ts";
import {
  markCardPaymentsIn,
  markOwnCardPayments,
  ownCardLast4,
  paysOwnCard,
  readTransferKeys,
  settleCardIn,
  settleCardPayoffs,
  settleOldCardDebt,
} from "../entries/transferRules.ts";
import { isTransferCandidate, releasePartners, splitParents } from "../entries/transfers.ts";
import { loadCategorizer } from "../imports/importFlow.ts";
import { matchOrders } from "../orders/orders.ts";
import { attachAccounts, type LinkedConnection, unlinkAccounts } from "./linking.ts";

export type SyncOut = components["schemas"]["SyncOut"];
export type SyncTxn = components["schemas"]["SyncTxn"];

export const cursorKey = (connectionId: string) => `linking.cursor.${connectionId}`;
export const LAST_SYNC_KEY = "linking.last_sync_at";
const MAX_ROUNDS = 20; // a first sync of a year of history is a few pages; this is a backstop

/** What a sync changed on this device (invariant 66): `added` new rows, `updated` rows whose
 * content changed (a pending row posting counts once), `removed` rows the bank took back;
 * `adopted` uploaded rows the bank matched, which look the same as before. */
export interface SyncReport {
  added: number;
  updated: number;
  adopted: number;
  removed: number;
  transfers: number;
}

const emptyReport = (): SyncReport => ({
  added: 0,
  updated: 0,
  adopted: 0,
  removed: 0,
  transfers: 0,
});

const linkedEntryId = (providerId: string) => `lnk-${providerId}`;

const inFlight = new Map<string, Promise<SyncReport | ApiFailure>>();

/**
 * Pull every page for one connection and apply it. Stops at the first failure. A second call
 * while one is running for the same connection (the return page and the background pull right
 * after linking) shares the running one, so the cursor is never read twice.
 */
export function syncConnection(
  db: StackdDb,
  connectionId: string,
  now: Date = new Date(),
  background = false,
): Promise<SyncReport | ApiFailure> {
  const running = inFlight.get(connectionId);
  if (running) return running;
  const job = runSync(db, connectionId, now, background).finally(() =>
    inFlight.delete(connectionId),
  );
  inFlight.set(connectionId, job);
  return job;
}

async function runSync(
  db: StackdDb,
  connectionId: string,
  now: Date,
  background: boolean,
): Promise<SyncReport | ApiFailure> {
  const total = emptyReport();
  for (let round = 0; round < MAX_ROUNDS; round += 1) {
    const saved = await db.settings.get(cursorKey(connectionId));
    const cursor = typeof saved?.value === "string" ? saved.value : null;
    const r = await clientFor(background).POST("/api/linking/{connection_id}/sync", {
      params: { path: { connection_id: connectionId } },
      body: { cursor },
    });
    const failure = failureOf(r);
    if (failure) return failure;
    const out = r.data as SyncOut;
    const report = await applySync(db, connectionId, out, now);
    for (const k of Object.keys(total) as Array<keyof SyncReport>) total[k] += report[k];
    if (!out.has_more) break;
  }
  await pullCards(db, connectionId, now, background);
  await db.settings.put({
    key: LAST_SYNC_KEY,
    value: now.toISOString(),
    updated_at: now.toISOString(),
  });
  return total;
}

/**
 * Chunk 3.5: the statement facts of this connection's linked cards (balance, dates, minimum,
 * limit, APR), stored on the device only. Asked only when a card from this connection is
 * linked here; a failure leaves the last facts in place (the transactions already synced).
 */
export async function pullCards(
  db: StackdDb,
  connectionId: string,
  now: Date = new Date(),
  background = false,
) {
  const mine = (await db.accounts.toArray()).filter(
    (a) => a.linked?.connection_id === connectionId,
  );
  // Any account of this bank on the device: its cards, and since December 6, 2026 its loans
  // and investment values too, come with one call after each sync.
  if (mine.length === 0) return;
  const cards = mine.filter((a) => a.type === "credit_card");
  const r = await clientFor(background).POST("/api/linking/{connection_id}/cards", {
    params: { path: { connection_id: connectionId } },
  });
  if (failureOf(r) || !r.data) return;
  await keepLoans(db, connectionId, r.data.loans ?? [], now);
  await keepInvestments(db, connectionId, r.data.investments ?? [], now);
  if (cards.length === 0) return;
  const byProvider = new Map(cards.map((a) => [a.linked?.account_id, a.id]));
  const stamp = now.toISOString();
  const rows: CardDetail[] = [];
  for (const c of r.data.cards) {
    const accountId = byProvider.get(c.account_id);
    if (!accountId) continue; // a card the user didn't add to this device
    const { account_id: _provider, ...facts } = c;
    rows.push({ ...facts, account_id: accountId, updated_at: stamp });
  }
  // Paid in full or carried (credit.carried): a card paid in full isn't debt (November 29,
  // 2026). From the card's own entries and its latest balance, which this sync just wrote.
  for (const row of rows) {
    const [entries, anchors] = await Promise.all([
      db.entries.where("account_id").equals(row.account_id).toArray(),
      db.balance_anchors.where("account_id").equals(row.account_id).toArray(),
    ]);
    const latest = anchors.sort(
      (a, b) => compareText(b.as_of, a.as_of) || compareText(b.created_at, a.created_at),
    )[0];
    if (!latest) continue;
    const result = await cardCarried(
      todayIso(now),
      row.statement_date,
      -latest.balance_cents, // a card's anchor is negative: what is owed
      entries.map((e) => ({ date: e.date, direction: e.direction, amount_cents: e.amount_cents })),
    ).catch(() => null);
    row.carried = result?.status ?? null;
  }
  if (rows.length) await db.card_details.bulkPut(rows);
  const dues = rows.flatMap((row) => {
    const due = cardDueDateOf(row);
    return due ? [due] : [];
  });
  if (dues.length) await db.card_due_dates.bulkPut(dues);
}

type LoanIn = NonNullable<components["schemas"]["CardsOut"]["loans"]>[number];
type InvestmentIn = NonNullable<components["schemas"]["CardsOut"]["investments"]>[number];

/** The id a linked loan or investment keeps on the device, so each update lands on the same row. */
export const linkedDebtId = (accountId: string) => `lnk-debt-${accountId}`;
export const linkedHoldingId = (accountId: string) => `lnk-nw-${accountId}`;

async function removedByPerson(db: StackdDb, table: "debts" | "net_worth_items", id: string) {
  return (await db.tombstones.get([table, id])) !== undefined;
}

/**
 * A linked bank's loans as debts (December 6, 2026): balance, rate and payment from the issuer
 * where it gives them; with no rate the debt waits for the person's own (`rate_missing`), and
 * one they already typed is kept. A loan the person removed stays removed.
 */
export async function keepLoans(db: StackdDb, connectionId: string, loans: LoanIn[], now: Date) {
  const stamp = now.toISOString();
  for (const loan of loans) {
    if (loan.balance_cents === null || loan.balance_cents === undefined) continue;
    const id = linkedDebtId(loan.account_id);
    if (await removedByPerson(db, "debts", id)) continue;
    const had = await db.debts.get(id);
    const hasRate = typeof loan.apr_bps === "number";
    const keptRate = had && !had.rate_missing ? had.apr_bps : null;
    await db.debts.put({
      ...(had ?? {}),
      id,
      label: had?.label ?? `${loan.name}${loan.mask ? ` ••${loan.mask}` : ""}`,
      balance_cents: Math.max(0, loan.balance_cents),
      balances: withLatest(had?.balances, dayOfIso(stamp), Math.max(0, loan.balance_cents)),
      apr_bps: hasRate ? (loan.apr_bps as number) : (keptRate ?? 0),
      rate_missing: !hasRate && keptRate === null,
      min_payment_cents: loan.payment_cents ?? had?.min_payment_cents ?? 0,
      kind: "loan",
      loan_kind: loan.kind as NonNullable<Debt["loan_kind"]>,
      linked: { connection_id: connectionId, account_id: loan.account_id },
      due_date: loan.due_date ?? null,
      payoff_date: loan.payoff_date ?? null,
      created_at: had?.created_at ?? stamp,
      updated_at: stamp,
    });
  }
}

/** A linked bank's investment and retirement accounts as Net worth values (December 6, 2026);
 * the person's Include choice is kept, and a removed one stays removed. */
export async function keepInvestments(
  db: StackdDb,
  connectionId: string,
  held: InvestmentIn[],
  now: Date,
) {
  const stamp = now.toISOString();
  for (const h of held) {
    if (h.balance_cents === null || h.balance_cents === undefined) continue;
    const id = linkedHoldingId(h.account_id);
    if (await removedByPerson(db, "net_worth_items", id)) continue;
    const had = await db.net_worth_items.get(id);
    await db.net_worth_items.put({
      ...(had ?? {}),
      id,
      kind: "asset",
      group: h.kind === "retirement" ? "retirement" : "investments",
      label: had?.label ?? `${h.name}${h.mask ? ` ••${h.mask}` : ""}`,
      value_cents: h.balance_cents,
      source: "manual",
      ref_id: null,
      included: had?.included ?? true,
      as_of: dayOfIso(stamp),
      origin: "linked",
      linked: { connection_id: connectionId, account_id: h.account_id },
      created_at: had?.created_at ?? stamp,
      updated_at: stamp,
    });
  }
}

function dayOfIso(iso: string): string {
  return iso.slice(0, 10);
}

/** The balances kept for "down $X since …": today's replaces today's, oldest first. */
function withLatest(
  list: Array<{ date: string; cents: number }> | undefined,
  date: string,
  cents: number,
): Array<{ date: string; cents: number }> {
  const rest = (list ?? []).filter((b) => b.date !== date);
  return [...rest, { date, cents }];
}

/** Credit habits (October 28, 2026): a card's current due date as a row to keep, with what the
 * statement asked for; the same due date seen again keeps the latest facts. */
function cardDueDateOf(detail: CardDetail): CardDueDate | null {
  if (!detail.due_date) return null;
  return {
    id: `${detail.account_id}:${detail.due_date}`,
    account_id: detail.account_id,
    due_date: detail.due_date,
    statement_balance_cents: detail.statement_balance_cents,
    minimum_cents: detail.minimum_cents,
    updated_at: detail.updated_at,
  };
}

interface Planned {
  put: Entry[];
  remove: string[];
  /** A posted entry whose pending partner also went this page: its pending partner's id. */
  lostPairs: Map<string, string>;
  receipts: Array<{ id: string; entry_id: string }>; // receipts moved to a posted entry
  anchors: BalanceAnchor[];
  report: SyncReport;
  /**
   * Every stored entry the plan rewrites or removes, with its `updated_at` as read. The write
   * checks each again inside its transaction: one the person changed meanwhile (an edit, a
   * split, a delete) means the page is planned again from what is stored now, so the plan's
   * copy never overwrites what they did (invariants 6 and 18).
   */
  basis: Map<string, string | undefined>;
  /** Each stored row as the plan first read it, to tell a real change from a repeat. */
  before: Map<string, Entry>;
  /** Uploaded rows the bank matched this page: changed underneath, the same to the person. */
  adopted: Set<string>;
}

/** The row as the plan read it; the first read wins. */
function remember(plan: Planned, e: Entry): void {
  if (!plan.basis.has(e.id)) plan.basis.set(e.id, e.updated_at);
  // A copy: later steps change the row they were given in place.
  if (!plan.before.has(e.id)) plan.before.set(e.id, structuredClone(e));
}

/** The same row in every field but `updated_at` (invariant 66). */
function sameRow(a: Entry, b: Entry): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  keys.delete("updated_at");
  for (const k of keys)
    if (
      JSON.stringify((a as unknown as Record<string, unknown>)[k]) !==
      JSON.stringify((b as unknown as Record<string, unknown>)[k])
    )
      return false;
  return true;
}

/** A stored row changed between planning a page and writing it. */
class StaleSync extends Error {
  constructor() {
    super("stale_sync");
    this.name = "StaleSync";
  }
}

const MAX_REPLANS = 5;

/**
 * Apply one page. Exported for tests: the network part is `syncConnection`. The page is planned
 * from a read of the device, then written in one transaction that first checks nothing it read
 * has changed; if something has, it is planned again (the cursor moves only with a write).
 */
export async function applySync(
  db: StackdDb,
  connectionId: string,
  out: SyncOut,
  now: Date = new Date(),
): Promise<SyncReport> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await applyOnce(db, connectionId, out, now);
    } catch (error) {
      if (!(error instanceof StaleSync) || attempt >= MAX_REPLANS) throw error;
    }
  }
}

async function applyOnce(
  db: StackdDb,
  connectionId: string,
  out: SyncOut,
  now: Date,
): Promise<SyncReport> {
  const stamp = now.toISOString();
  const today = todayIso(now);
  const accounts = (await db.accounts.toArray()).filter(
    (a) => a.linked?.connection_id === connectionId,
  );
  const byProviderAccount = new Map(accounts.map((a) => [a.linked?.account_id as string, a]));
  const plan: Planned = {
    put: [],
    remove: [],
    lostPairs: new Map(),
    receipts: [],
    anchors: [],
    report: emptyReport(),
    basis: new Map(),
    before: new Map(),
    adopted: new Set(),
  };
  const names = await savedNames(db);
  const transferKeys = await readTransferKeys(db);
  const cardsOf = new Map<string, Set<string>>(); // account id -> the person's other cards
  const ownCardPayments = new Set<string>(); // entry ids that pay one of the person's cards

  // Removed rows (including a pending row the bank has now posted).
  const removedParents = new Map<string, Entry>(); // provider id -> the removed entry
  for (const providerId of out.removed) {
    const gone = await db.entries.where("provider_txn_id").equals(providerId).toArray();
    for (const e of gone) remember(plan, e);
    plan.remove.push(...gone.map((e) => e.id));
    const parent = gone.find((e) => !e.split_parent_id);
    if (parent) removedParents.set(providerId, parent);
  }
  const bankCents = new Map<string, number>(); // entry id -> the bank's full amount
  const replaces = new Map<string, string>(); // a posted entry's id -> its pending entry's id

  const categorize = await loadCategorizer(db);
  const claimed = new Set<string>(); // entries adopted or written in this page
  const fingerprints = new Map<string, Set<string>>(); // account -> fingerprints used this page
  const hinted: Entry[] = [];

  for (const txn of [...out.added, ...out.modified]) {
    const account = byProviderAccount.get(txn.account_id);
    if (!account) continue; // a loan or brokerage account the device does not track
    const direction = txn.direction as Direction;
    const description = maskNumbers(txn.description.trim());
    const fp = await engine.call<{
      fingerprint: string;
      clean_description: string;
      merchant_key: string;
    }>("fingerprint.row", {
      account_id: account.id,
      date: txn.date,
      amount_cents: direction === "out" ? -txn.amount_cents : txn.amount_cents,
      description,
    });

    // The entry itself, never a split part (parts split before October 25, 2026 copied the id).
    const byProvider = (providerId: string) =>
      db.entries
        .where("provider_txn_id")
        .equals(providerId)
        .filter((e) => !e.split_parent_id)
        .first();
    const known =
      (await byProvider(txn.transaction_id)) ??
      (txn.pending_transaction_id ? await byProvider(txn.pending_transaction_id) : undefined);
    if (known && !plan.remove.includes(known.id)) {
      remember(plan, known);
      const fingerprint = await freeFingerprint(
        db,
        account,
        fp.fingerprint,
        known.id,
        fingerprints,
      );
      plan.put.push({
        ...known,
        date: txn.date,
        amount_cents: txn.amount_cents,
        direction,
        // A name the person gave is kept; otherwise a saved name, else the bank's text.
        merchant:
          known.source !== "linked" || known.renamed
            ? known.merchant
            : (names.get(fp.merchant_key) ?? (description || known.merchant)),
        clean_description: fp.clean_description,
        raw_description: description,
        fingerprint,
        provider_txn_id: txn.transaction_id,
        pending: txn.pending,
        updated_at: stamp,
      });
      claimed.add(known.id);
      bankCents.set(known.id, txn.amount_cents);
      continue;
    }

    const twin = await uploadedTwin(db, account, fp.fingerprint, txn, claimed);
    if (twin) {
      remember(plan, twin);
      plan.put.push({
        ...twin,
        provider_txn_id: txn.transaction_id,
        pending: txn.pending,
        updated_at: stamp,
      });
      claimed.add(twin.id);
      plan.report.adopted += 1;
      plan.adopted.add(twin.id);
      continue;
    }

    const id = linkedEntryId(txn.transaction_id);
    const fingerprint = await freeFingerprint(db, account, fp.fingerprint, id, fingerprints);
    const cat = await categorize(description, direction);
    if (!cardsOf.has(account.id)) cardsOf.set(account.id, await ownCardLast4(db, account.id));
    // Money out the person said is always a transfer (transferRules.ts) is one, unpaired.
    const alwaysTransfer = direction === "out" && transferKeys.has(fp.merchant_key);
    // A payment to one of their own cards (invariant 105) is one too, once pairing below finds
    // no other side.
    if (
      direction === "out" &&
      cat.is_transfer_hint &&
      paysOwnCard(description, cardsOf.get(account.id) as Set<string>)
    )
      ownCardPayments.add(id);
    const entry: Entry = {
      id,
      date: txn.date,
      amount_cents: txn.amount_cents,
      direction,
      merchant:
        names.get(fp.merchant_key) ??
        (description || (direction === "in" ? "Money in" : "Money out")),
      clean_description: fp.clean_description,
      raw_description: description,
      // A payment to a card keeps Debt payoff until pairing below says it went to one of the
      // person's own linked cards (November 30, 2026: payments to unlinked cards were left
      // uncategorized and asked about as savings).
      category_id:
        alwaysTransfer || (cat.is_transfer_hint && cat.category_id !== DEBT_PAYOFF)
          ? null
          : cat.category_id,
      account_id: account.id,
      source: "linked",
      receipt_id: null,
      import_id: null,
      fingerprint,
      provider_txn_id: txn.transaction_id,
      pending: txn.pending,
      is_transfer: alwaysTransfer,
      transfer_pair_id: null,
      split_parent_id: null,
      is_recurring: false,
      ...(cat.is_transfer_hint && !alwaysTransfer ? { transfer_hint: true } : {}),
      created_at: stamp,
      updated_at: stamp,
    };
    plan.put.push(entry);
    claimed.add(id);
    bankCents.set(id, txn.amount_cents);
    const pendingParent = txn.pending_transaction_id
      ? removedParents.get(txn.pending_transaction_id)
      : undefined;
    if (pendingParent) {
      replaces.set(id, pendingParent.id);
      await carryEdits(db, plan, pendingParent, entry);
    }
    plan.report.added += 1;
    if (cat.is_transfer_hint && !txn.pending) hinted.push(entry);
  }

  // Both sides of a transfer posted in this page: each pairs with the other's posted entry
  // (October 27, 2026); a side that didn't post is gone, and its partner counts again.
  const postedFor = new Map([...replaces].map(([posted, pending]) => [pending, posted]));
  for (const [postedId, pendingPartner] of plan.lostPairs) {
    const self = plan.put.find((e) => e.id === postedId);
    const partner = postedFor.get(pendingPartner);
    if (!self) continue;
    if (partner) self.transfer_pair_id = partner;
    else self.is_transfer = false;
  }

  await settleSplits(db, plan, bankCents, replaces, removedParents, stamp);

  const { others: paired, count } = await pairTransfers(db, hinted, plan);
  plan.report.transfers = count;
  const cardAccounts = new Set(accounts.filter((a) => a.type === "credit_card").map((a) => a.id));
  for (const e of plan.put) {
    if (e.is_transfer) continue;
    // A payment to one of the person's cards (invariant 105), or a payment into a card whose
    // other side isn't here (invariant 107): moving money, never spending or income.
    const paidIn = e.direction === "in" && e.transfer_hint && cardAccounts.has(e.account_id);
    if (ownCardPayments.has(e.id) || paidIn) {
      e.is_transfer = true;
      e.category_id = null;
      delete e.transfer_hint;
    } else if (e.transfer_hint && e.direction === "out" && e.category_id === DEBT_PAYOFF) {
      // Paid to a card that isn't linked: debt paid down, never "moved to savings?".
      delete e.transfer_hint;
    }
  }

  for (const b of out.balances) {
    const account = byProviderAccount.get(b.account_id);
    if (!account) continue;
    // A card's "current" is what is owed: a negative balance for the device, like a statement.
    const cents = account.type === "credit_card" ? -b.current_cents : b.current_cents;
    plan.anchors.push({
      id: `lnk-bal-${account.id}-${today}`,
      account_id: account.id,
      as_of: today,
      balance_cents: cents,
      source: "linked",
      created_at: stamp,
    });
  }
  // Count what changes on this device (invariant 66): a row the bank sent again exactly as stored
  // is not written and not "updated"; a posted row taking its pending row's place is one update,
  // not one new and one removed; split parts follow their entry and are not counted.
  plan.put = plan.put.filter((e) => {
    const stored = plan.before.get(e.id);
    return !(stored && sameRow(stored, e));
  });
  const replaced = new Set(replaces.values());
  const wasPart = (id: string) => Boolean(plan.before.get(id)?.split_parent_id);
  const written = new Set(plan.put.map((e) => e.id));
  plan.report.added = 0;
  plan.report.updated = 0;
  // The bank's new rows, for the person's split rules once they are stored (December 7, 2026).
  const fresh: string[] = [];
  for (const e of plan.put) {
    // The bank's own rows only: a partner or a part moved along with one isn't another change.
    if (e.split_parent_id || !claimed.has(e.id)) continue;
    const stored = plan.before.get(e.id);
    if (stored) {
      if (!plan.adopted.has(e.id)) plan.report.updated += 1;
    } else if (replaces.has(e.id)) {
      plan.report.updated += 1;
      // A card charge usually arrives pending, then posts as a new row: the posted row is the
      // one a split rule splits (one the person already split has its parts, and is left).
      fresh.push(e.id);
    } else {
      plan.report.added += 1;
      fresh.push(e.id);
    }
  }
  plan.report.removed = plan.remove.filter(
    (id) => !wasPart(id) && !replaced.has(id) && !written.has(id),
  ).length;

  await db.transaction(
    "rw",
    [db.entries, db.balance_anchors, db.settings, db.tombstones, db.receipts, db.files],
    async () => {
      for (const [id, at] of plan.basis) {
        const current = await db.entries.get(id);
        if (!current || current.updated_at !== at) throw new StaleSync();
      }
      for (const r of plan.receipts)
        await db.receipts.update(r.id, { entry_id: r.entry_id, updated_at: stamp });
      if (plan.remove.length) {
        // A receipt a posted row did not take over goes with its entry (moved ones point on now)
        const kept = new Set(plan.put.map((e) => e.id));
        await deleteReceiptsOf(
          db,
          plan.remove.filter((id) => !kept.has(id)),
        );
        await db.entries.bulkDelete(plan.remove);
        await recordDeletion(db, "entries", plan.remove, now);
        await releasePartners(db, plan.remove, stamp); // before the puts, which relink posted rows
      }
      if (plan.put.length || paired.length) await db.entries.bulkPut([...plan.put, ...paired]);
      if (plan.anchors.length) await db.balance_anchors.bulkPut(plan.anchors);
      await db.settings.put({
        key: cursorKey(connectionId),
        value: out.next_cursor,
        updated_at: stamp,
      });
    },
  );
  await applySplitRules(db, fresh);
  if (fresh.length) await matchOrders(db).catch(() => 0);
  return plan.report;
}

/**
 * A posted row keeps what the person did to its pending row: the category, their name, the
 * note and tags, Don't count, the transfer and recurring marks, the period it counts in, their
 * split, refund and card-money-in calls, and the receipt (moved to the
 * posted entry, as is the other side of a transfer). Its id follows the bank's new id, so two
 * devices that sync the same row agree on it.
 */
async function carryEdits(db: StackdDb, plan: Planned, pending: Entry, posted: Entry) {
  if (pending.category_id !== null || pending.is_transfer) posted.category_id = pending.category_id;
  if (pending.renamed) {
    posted.merchant = pending.merchant;
    posted.renamed = true;
  }
  if (pending.note) posted.note = pending.note;
  if (pending.tags?.length) posted.tags = pending.tags;
  if (pending.not_counted) posted.not_counted = true;
  // Ticked in New entries: the posted row stays ticked (December 5, 2026).
  if (pending.reviewed_at) posted.reviewed_at = pending.reviewed_at;
  posted.is_recurring = pending.is_recurring;
  // The period it counts in and the person's other calls on it (M6, December 15, 2026: a
  // Nov 28 paycheck moved to Dec 1 went back to November when the bank posted it).
  if (pending.count_on) posted.count_on = pending.count_on;
  if (pending.count_month) posted.count_month = pending.count_month;
  if (pending.refund_wait) posted.refund_wait = pending.refund_wait;
  if (pending.paid_back) posted.paid_back = true;
  if (pending.split_bill) posted.split_bill = pending.split_bill;
  if (pending.split_settle) posted.split_settle = pending.split_settle;
  if (pending.card_in && pending.card_in !== "ask") posted.card_in = pending.card_in;
  if (pending.receipt_id) {
    posted.receipt_id = pending.receipt_id;
    plan.receipts.push({ id: pending.receipt_id, entry_id: posted.id });
  }
  if (pending.is_transfer) {
    posted.is_transfer = true;
    posted.transfer_pair_id = pending.transfer_pair_id;
    if (pending.transfer_pair_id) {
      let other = plan.put.find((e) => e.id === pending.transfer_pair_id);
      if (!other) {
        other = await db.entries.get(pending.transfer_pair_id);
        if (other) remember(plan, other);
      }
      if (other && !plan.remove.includes(other.id)) {
        other.transfer_pair_id = posted.id;
        other.updated_at = posted.updated_at;
        if (!plan.put.includes(other)) plan.put.push(other);
      } else {
        // The other side went too: it may have posted in this same page (relinked below).
        posted.transfer_pair_id = null;
        plan.lostPairs.set(posted.id, pending.transfer_pair_id);
      }
    }
  }
}

/**
 * A split entry is the bank's row minus its parts, so a sync that sets the bank's amount
 * subtracts the parts again; a posted row takes over its pending row's parts. When the bank's
 * amount no longer covers the parts, they go and the entry is whole again. Parts of a removed
 * entry that nothing took over go with it. Never two copies of the same money.
 */
async function settleSplits(
  db: StackdDb,
  plan: Planned,
  bankCents: Map<string, number>,
  replaces: Map<string, string>,
  removedParents: Map<string, Entry>,
  stamp: string,
): Promise<void> {
  const removing = new Set(plan.remove);
  const kept = new Set<string>();
  const parts: Entry[] = [];
  // A part can be split again, so parts are collected all the way down.
  const partsOf = splitTree(await db.entries.filter((e) => !!e.split_parent_id).toArray());
  for (const entry of plan.put) {
    const cents = bankCents.get(entry.id);
    if (cents === undefined) continue;
    const parents = new Set([entry.id, replaces.get(entry.id)].filter((x) => x !== undefined));
    const mine = partsOf(parents);
    if (mine.length === 0) continue;
    for (const p of mine) remember(plan, p);
    const split = mine.reduce((sum, e) => sum + e.amount_cents, 0);
    if (split >= cents) {
      for (const p of mine) removing.add(p.id);
      continue;
    }
    entry.amount_cents = cents - split;
    for (const p of mine) {
      const { provider_txn_id: _id, pending: _pending, ...rest } = p;
      kept.add(p.id);
      removing.delete(p.id);
      parts.push({
        ...rest,
        // a direct part follows the bank's row (a posted row takes over its pending row's parts);
        // a part's part keeps pointing at its own part
        split_parent_id: parents.has(p.split_parent_id as string) ? entry.id : p.split_parent_id,
        date: entry.date,
        direction: entry.direction,
        updated_at: stamp,
      });
    }
  }
  const orphaned = [...removedParents.values()].map((e) => e.id);
  for (const p of partsOf(orphaned)) {
    remember(plan, p);
    if (!kept.has(p.id)) removing.add(p.id);
  }
  plan.remove = [...removing];
  plan.put.push(...parts);
}

/** The fingerprint for this row, suffixed -2, -3… if another entry in the account holds it. */
async function freeFingerprint(
  db: StackdDb,
  account: Account,
  base: string,
  selfId: string,
  used: Map<string, Set<string>>,
): Promise<string> {
  const taken = used.get(account.id) ?? new Set<string>();
  used.set(account.id, taken);
  for (let n = 1; ; n += 1) {
    const candidate = n === 1 ? base : `${base}-${n}`;
    if (taken.has(candidate)) continue;
    const holder = await db.entries
      .where("[account_id+fingerprint]")
      .equals([account.id, candidate])
      .first();
    if (!holder || holder.id === selfId) {
      taken.add(candidate);
      return candidate;
    }
  }
}

/**
 * An uploaded (or hand-entered) entry in the same account that is this transaction: the same
 * fingerprint, else the same date, amount and direction. Never one already tied to a provider
 * row, and never one claimed earlier in this page.
 */
async function uploadedTwin(
  db: StackdDb,
  account: Account,
  fingerprint: string,
  txn: SyncTxn,
  claimed: Set<string>,
): Promise<Entry | undefined> {
  // Uploaded rows, and rows from a link since disconnected (no bank id left, invariant 106);
  // never a split part, which carries no bank id by design.
  const free = (e: Entry) => !e.provider_txn_id && !e.split_parent_id && !claimed.has(e.id);
  const same = await db.entries
    .where("[account_id+fingerprint]")
    .equals([account.id, fingerprint])
    .first();
  if (same && free(same)) return same;
  const sameDay = await db.entries
    .where("[account_id+date]")
    .equals([account.id, txn.date])
    .toArray();
  return sameDay
    .filter((e) => free(e) && e.amount_cents === txn.amount_cents && e.direction === txn.direction)
    .sort((a, b) => compareText(a.created_at, b.created_at) || compareText(a.id, b.id))[0];
}

/**
 * Transfer-looking rows (the keyword table's hint) paired by `cashflow.match_transfers` with the
 * other side in another account within 5 days. Both sides become transfers and drop out of In
 * and Out, exactly like a transfer confirmed after an import. Never a row this page removes
 * (pairing it would write it back while its tombstone travels). Returns the pairs made and the
 * already-stored other sides to rewrite.
 */
async function pairTransfers(
  db: StackdDb,
  hinted: Entry[],
  plan: Planned,
): Promise<{ others: Entry[]; count: number }> {
  const page = plan.put;
  const removing = new Set(plan.remove);
  if (hinted.length === 0) return { others: [], count: 0 };
  const dates = hinted.map((e) => e.date).sort();
  const lo = addDaysIso(dates[0] as string, -5);
  const hi = addDaysIso(dates[dates.length - 1] as string, 5);
  const stored = await db.entries.where("date").between(lo, hi, true, true).toArray();
  const pool = new Map<string, Entry>();
  // The same candidates import and marking by hand take (`isTransferCandidate`).
  const parents = await splitParents(db, page);
  for (const e of [...stored, ...page])
    if (!removing.has(e.id) && isTransferCandidate(e, parents)) pool.set(e.id, e);
  const asRule = (e: Entry): RuleEntry => ({
    id: e.id,
    date: e.date,
    amount_cents: e.amount_cents,
    direction: e.direction,
    is_transfer: false,
    category_id: null,
    category_kind: null,
    account_id: e.account_id,
  });
  const hintedIds = new Set(hinted.map((e) => e.id));
  const pairs = await matchTransfers([...pool.values()].map(asRule));
  const others: Entry[] = [];
  let count = 0;
  for (const pair of pairs) {
    const mine = hintedIds.has(pair.out_id)
      ? pair.out_id
      : hintedIds.has(pair.in_id)
        ? pair.in_id
        : null;
    if (!mine) continue;
    const otherId = mine === pair.out_id ? pair.in_id : pair.out_id;
    const self = page.find((e) => e.id === mine);
    const other = page.find((e) => e.id === otherId) ?? pool.get(otherId);
    if (!self || !other || self.is_transfer || other.is_transfer) continue;
    count += 1;
    if (!page.includes(other)) remember(plan, other);
    Object.assign(self, { is_transfer: true, category_id: null, transfer_pair_id: other.id });
    const updatedOther = {
      ...other,
      is_transfer: true,
      category_id: null,
      transfer_pair_id: self.id,
      updated_at: self.updated_at,
    };
    const inPage = page.find((e) => e.id === otherId);
    if (inPage) Object.assign(inPage, updatedOther);
    else others.push(updatedOther);
  }
  return { others, count };
}

/** The default Debt payoff category (data/defaults.ts): where a card payment lands. */
const DEBT_PAYOFF = "cat-debt-payoff";

export const SYNC_EVERY_MS = 15 * 60 * 1000; // on open, then at most every 15 minutes (owner sign-off, October 27, 2026)

export interface SyncAllResult {
  report: SyncReport;
  failures: Array<{ connection_id: string; code: string }>;
}

/** Sync every connection that can be read (status ok). Skips ones waiting on the user. */
export async function syncAll(
  db: StackdDb,
  connections: Array<{ id: string; status: string }>,
  now: Date = new Date(),
  background = false,
): Promise<SyncAllResult> {
  const total = emptyReport();
  const failures: SyncAllResult["failures"] = [];
  for (const c of connections) {
    if (c.status !== "ok") continue;
    const result = await syncConnection(db, c.id, now, background);
    if ("status" in result && "code" in result) {
      failures.push({ connection_id: c.id, code: result.code });
      continue;
    }
    for (const k of Object.keys(total) as Array<keyof SyncReport>) total[k] += result[k];
  }
  // Rows synced before invariant 105 that paid one of the person's own cards: put right once.
  total.transfers += (await markOwnCardPayments(db)).length;
  total.transfers += (await markCardPaymentsIn(db)).length;
  // Every other row of money in on a card: a payment, a refund, or asked (invariant 143).
  total.transfers += (await settleCardIn(db)).length;
  // Payments to a card counted as Debt payoff before the card was linked (M8).
  total.transfers += (await settleCardPayoffs(db)).length;
  // What a card owed before Qash held it: Paying off cards until $0 (invariant 148).
  await settleOldCardDebt(db).catch(() => []);
  return { report: total, failures };
}

/**
 * The background pull: only when this device has a linked account (so nothing is asked of the
 * server otherwise), and only when the last pull is old or the provider said there is news.
 */
/**
 * Refresh automatically (owner, December 6, 2026): on by default, so linked banks update when
 * the app opens and every 15 minutes while it's open; off, they update only on Refresh now.
 * Synced like other settings, so the choice follows the person to each device.
 */
export const AUTO_REFRESH_SETTING = "linking.auto_refresh";

async function autoRefreshOn(db: StackdDb): Promise<boolean> {
  return (await db.settings.get(AUTO_REFRESH_SETTING))?.value !== false;
}

export async function syncIfDue(
  db: StackdDb,
  now: Date = new Date(),
): Promise<SyncAllResult | null> {
  if (!(await autoRefreshOn(db))) return null;
  const linked = (await db.accounts.toArray()).some((a) => a.linked);
  if (!linked) return null;
  const r = await clientFor(true).GET("/api/linking");
  if (failureOf(r)) return null;
  const connections = (r.data as components["schemas"]["LinkingOut"]).connections;
  // A connection the server no longer lists was revoked (60 days unused, or from another
  // device): its accounts keep every entry and simply stop being linked (chunk 3.4).
  const live = new Set(connections.map((c) => c.id));
  const gone = new Set(
    (await db.accounts.toArray())
      .map((a) => a.linked?.connection_id)
      .filter((id): id is string => typeof id === "string" && !live.has(id)),
  );
  for (const id of gone) await unlinkAccounts(db, id);
  const last = await db.settings.get(LAST_SYNC_KEY);
  const lastAt = typeof last?.value === "string" ? Date.parse(last.value) : 0;
  const stale = now.getTime() - lastAt >= SYNC_EVERY_MS;
  const news = connections.some((c) => c.updates_available);
  if (!stale && !news) return null;
  return syncAll(db, connections, now, true);
}

/** "3 new, 1 updated" for a status line; empty when nothing changed. */
/** "3 new · 1 updated · 2 removed", only what changed on this device; "" when nothing did
 * (invariant 66). An uploaded row the bank matched looks the same, so it isn't counted. */
export function describeReport(r: SyncReport): string {
  const parts: string[] = [];
  if (r.added) parts.push(`${r.added} new`);
  if (r.updated) parts.push(`${r.updated} updated`);
  if (r.removed) parts.push(`${r.removed} removed`);
  return parts.join(" · ");
}

/**
 * Bring it here (owner, December 6, 2026: "whichever device I log in from, it should carry over
 * the data"): the connection's shared accounts, read from the provider again and attached on
 * this device, then a first sync from the start so this device gets the bank's history. The
 * cursor is set back (not deleted) so a backup's older cursor never wins over it.
 */
export async function bringHere(
  db: StackdDb,
  connectionId: string,
): Promise<ApiFailure | { accounts: number; added: number }> {
  const r = await clientFor(false).POST("/api/linking/{connection_id}/accounts", {
    params: { path: { connection_id: connectionId } },
  });
  const failure = failureOf(r);
  if (failure) return failure;
  const { used } = await attachAccounts(db, [r.data as LinkedConnection]);
  await db.settings.put({
    key: cursorKey(connectionId),
    value: null,
    updated_at: new Date().toISOString(),
  });
  const report = await syncConnection(db, connectionId);
  if ("code" in report) return report;
  return { accounts: used.length, added: report.added };
}
