import {
  addDays,
  addMonths as addMonthsDay,
  daysInMonth,
  iso,
  parseDate,
} from "@stackd/rules/dates";
import { type Entry, newId, type StackdDb } from "../../data/db.ts";
import { roundDiv } from "../../engine/bridge.ts";
import { formatDay, formatMonth } from "../../lib/format.ts";
import { tidyName } from "../../lib/tidyName.ts";
import { ruleText } from "../review/review.ts";

/**
 * Check (owner decisions, November 30, 2026: "ask a user to make corrections", then "build the
 * first look and one off amounts" and "rent/mortgage ... separate the regular payment from the
 * principal"). The rows that change a month most, each asked once:
 * - invest: money out sorted into Investing. Saved (keep) or Spent (Other, and a rule so the
 *   merchant's future rows go there too). Once per merchant.
 * - card: a payment to a card Qash can't see (Debt payoff). Spent, with Link beside it. Once
 *   per merchant.
 * - refund: money back from a card, paired as a transfer. Income (counted in In) or Not income.
 *   Once per row.
 * - housing: a Rent / mortgage payment. Mortgage or Rent names the category; with Mortgage,
 *   an optional extra to principal is split off as Extra on loans (saved), this row and every
 *   later one from the merchant (`housing.extra`). Once per merchant.
 * - one_off: money out at least `ONE_OFF_TIMES` the merchant's usual and `ONE_OFF_MIN_OVER_CENTS`
 *   above it (the median of at least
 *   `ONE_OFF_MIN_SEEN` earlier charges in the `ONE_OFF_DAYS` before). Looks right, or Edit.
 *   Once per row.
 * - money_in: money in with no category on a bank account that isn't pay (invariant 147): Income
 *   (Other income, counted in In) or Refund (the category of the store's charge on that account
 *   in the last 180 days, else Other, so it nets against spending). Once per row.
 * The answers live in `settings` `money.checked` (key → choice), synced like other settings.
 */
export const CHECKED = "money.checked";
/** Merchant (the rule text, upper case) → the extra to principal split off each payment. */
const HOUSING_EXTRA = "housing.extra";

/** One-off: 3× the usual (owner, November 30, 2026, as proposed in chat). */
const ONE_OFF_TIMES = 3;
const ONE_OFF_MIN_SEEN = 2;
const ONE_OFF_DAYS = 180;
/** And at least $100 over it, so a big grocery shop isn't flagged (owner, November 30, 2026). */
const ONE_OFF_MIN_OVER_CENTS = 10000;

type CheckKind =
  | "invest"
  | "card"
  | "refund"
  | "housing"
  | "one_off"
  | "pay_month"
  | "card_in"
  | "money_in";
export type CheckChoice =
  | "saved"
  | "spent"
  | "income"
  | "not_income"
  | "mortgage"
  | "rent"
  | "looks_right"
  | "next_month"
  | "this_month"
  | "paid_card"
  | "refund_back"
  | "refund_in";

export interface CheckRow {
  key: string;
  kind: CheckKind;
  entry: Entry;
  label: string;
  /** The choices offered, the first one the default. */
  choices: CheckChoice[];
  /** One-off: the merchant's usual amount. */
  usualCents?: number;
  /** Words for a choice that depend on the row: pay's months ("December" / "November"). */
  labels?: Partial<Record<CheckChoice, string>>;
}

export const CHOICE_LABEL: Record<CheckChoice, string> = {
  saved: "Saved",
  spent: "Spent",
  income: "Income",
  not_income: "Not income",
  mortgage: "Mortgage",
  rent: "Rent",
  looks_right: "Looks right",
  next_month: "Next month",
  this_month: "This month",
  paid_card: "Paid my card",
  refund_back: "A refund",
  refund_in: "Refund",
};

const INVESTING = "cat-investing";
const DEBT_PAYOFF = "cat-debt-payoff";
const OTHER = "cat-other";
const REFUND = "cat-refund";
const HOUSING = "cat-rent";
const PAYCHECK = "cat-paycheck";
const OTHER_INCOME = "cat-other-income";
/** How far back a refund looks for the store's own charge (invariants 143 and 147). */
const REFUND_LOOKBACK_DAYS = 180;

/**
 * The category a refund takes (invariants 143 and 147): the store's newest charge on the same
 * account in the `REFUND_LOOKBACK_DAYS` before it, so it nets against what was bought; else
 * Other. `bought` is money out, any order.
 */
function refundCategoryOf(e: Entry, bought: readonly Entry[]): string {
  return refundStoreOf(e, bought)?.category_id ?? OTHER;
}

/** The store's newest charge a refund belongs with (`refundCategoryOf`); null when none. */
export function refundStoreOf(e: Entry, bought: readonly Entry[]): Entry | null {
  const from = new Date(`${e.date}T00:00:00Z`);
  from.setUTCDate(from.getUTCDate() - REFUND_LOOKBACK_DAYS);
  const since = from.toISOString().slice(0, 10);
  const store = bought
    .filter(
      (b) =>
        b.direction === "out" &&
        !b.is_transfer &&
        b.account_id === e.account_id &&
        b.date <= e.date &&
        b.date >= since &&
        merchantOf(b) === merchantOf(e),
    )
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))[0];
  return store ?? null;
}
/** Pay this close to a month's end may be for the next month (owner, December 1, 2026). */
const PAY_MONTH_LAST_DAYS = 3;
/** Payer (as Check names it) → true when their end-of-month pay is for the next month. */
export const PAY_NEXT_MONTH = "pay.next_month";

function inLastDays(date: string): boolean {
  const day = Number(date.slice(8, 10));
  return day > daysInMonth(parseDate(date)) - PAY_MONTH_LAST_DAYS;
}

/** "2026-11-30" → "2026-12". */
function nextMonth(date: string): string {
  return iso(addMonthsDay(parseDate(`${date.slice(0, 7)}-01`), 1)).slice(0, 7);
}

function monthName(month: string): string {
  return formatMonth(`${month}-01`).split(" ")[0] ?? month;
}
const EXTRA = "cat-extra-loans";

/**
 * The merchant a row belongs to: its bank text tidied (reference tails like "••0109 WEB ID: …"
 * dropped), upper case. Each payment to a card carries its own reference, so the raw text alone
 * asked about the same card once per payment (found November 30, 2026).
 */
export const merchantOf = (e: Entry) => tidyName(ruleText(e)).toUpperCase();

function keyFor(kind: CheckKind, e: Entry): string {
  return kind === "refund" || kind === "one_off" || kind === "card_in" || kind === "money_in"
    ? `${kind}:${e.id}`
    : `${kind}:${merchantOf(e)}`;
}

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2
    ? (s[mid] as number)
    : Math.round(((s[mid - 1] as number) + (s[mid] as number)) / 2);
}

/** The month's rows to check, newest first. `history` is money out before the month. */
export function checkRows(
  entries: Entry[],
  cardAccounts: Set<string>,
  byId: Map<string, Entry>,
  answered: Record<string, CheckChoice>,
  history: Entry[] = [],
): CheckRow[] {
  const out: CheckRow[] = [];
  const seen = new Set<string>();
  const sorted = [...entries].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  const before = new Map<string, Entry[]>();
  for (const h of history) {
    if (h.direction !== "out" || h.is_transfer || h.split_parent_id) continue;
    const k = merchantOf(h);
    before.set(k, [...(before.get(k) ?? []), h]);
  }
  for (const e of sorted) {
    if (e.split_parent_id || e.not_counted) continue;
    const spending = e.direction === "out" && !e.is_transfer;
    let kind: CheckKind | null = null;
    let usualCents: number | undefined;
    // Money in on a card we took as a payment without its words saying so (invariant 143).
    if (e.direction === "in" && e.card_in === "ask") kind = "card_in";
    // Money in with no category on a bank account that isn't moved pay: asked, never guessed.
    else if (
      e.direction === "in" &&
      !e.is_transfer &&
      !e.category_id &&
      !e.count_on &&
      !e.count_month &&
      !cardAccounts.has(e.account_id)
    )
      kind = "money_in";
    else if (
      e.direction === "in" &&
      !e.is_transfer &&
      e.category_id === PAYCHECK &&
      !e.count_month &&
      inLastDays(e.date)
    )
      kind = "pay_month";
    else if (spending && e.category_id === INVESTING) kind = "invest";
    else if (spending && e.category_id === DEBT_PAYOFF) kind = "card";
    else if (spending && e.category_id === HOUSING) kind = "housing";
    else if (e.direction === "in" && e.is_transfer && e.transfer_pair_id) {
      const other = byId.get(e.transfer_pair_id);
      if (other && other.direction === "out" && cardAccounts.has(other.account_id)) kind = "refund";
    } else if (spending) {
      const start = new Date(`${e.date}T00:00:00Z`);
      start.setUTCDate(start.getUTCDate() - ONE_OFF_DAYS);
      const from = start.toISOString().slice(0, 10);
      const earlier = (before.get(merchantOf(e)) ?? [])
        .concat(
          entries.filter(
            (x) =>
              x.id !== e.id &&
              x.direction === "out" &&
              !x.is_transfer &&
              merchantOf(x) === merchantOf(e),
          ),
        )
        .filter((x) => x.date < e.date && x.date >= from)
        .map((x) => x.amount_cents);
      if (earlier.length >= ONE_OFF_MIN_SEEN) {
        const usual = median(earlier);
        if (
          usual > 0 &&
          e.amount_cents >= usual * ONE_OFF_TIMES &&
          e.amount_cents - usual >= ONE_OFF_MIN_OVER_CENTS
        ) {
          kind = "one_off";
          usualCents = usual;
        }
      }
    }
    if (!kind) continue;
    const key = keyFor(kind, e);
    if (answered[key] || seen.has(key)) continue;
    seen.add(key);
    out.push({
      key,
      kind,
      entry: e,
      label:
        kind === "refund"
          ? "Money back from a card"
          : kind === "card_in"
            ? "Money in on your card"
            : kind === "money_in"
              ? `${tidyName(e.merchant)} · pay or a refund?`
              : kind === "pay_month"
                ? `Pay on ${formatDay(e.date)} · for which month?`
                : tidyName(e.merchant),
      choices:
        kind === "invest"
          ? ["saved", "spent"]
          : kind === "card"
            ? ["spent"]
            : kind === "housing"
              ? ["mortgage", "rent"]
              : kind === "one_off"
                ? ["looks_right"]
                : kind === "pay_month"
                  ? ["next_month", "this_month"]
                  : kind === "card_in"
                    ? ["paid_card", "refund_back"]
                    : kind === "money_in"
                      ? ["income", "refund_in"]
                      : ["income", "not_income"],
      ...(usualCents !== undefined ? { usualCents } : {}),
      ...(kind === "pay_month"
        ? {
            labels: {
              next_month: monthName(nextMonth(e.date)),
              this_month: monthName(e.date.slice(0, 7)),
            },
          }
        : {}),
    });
  }
  return out;
}

/** Everything `checkRows` needs, read from the device for these entries. */
export async function loadCheckRows(
  db: StackdDb,
  entries: Entry[],
  monthStart: string | null = null,
): Promise<CheckRow[]> {
  // Pay from the last days of the month before is asked about in this month too.
  if (monthStart) {
    const from = iso(addDays(parseDate(monthStart), -PAY_MONTH_LAST_DAYS));
    const before = iso(addDays(parseDate(monthStart), -1));
    const late = await db.entries.where("date").between(from, before, true, true).toArray();
    const seen = new Set(entries.map((e) => e.id));
    entries = [...entries, ...late.filter((e) => !seen.has(e.id) && e.direction === "in")];
  }
  if (entries.length === 0) return [];
  const answered = ((await db.settings.get(CHECKED))?.value ?? {}) as Record<string, CheckChoice>;
  const cards = new Set(
    (await db.accounts.toArray()).filter((a) => a.type === "credit_card").map((a) => a.id),
  );
  const pairIds = entries.flatMap((e) => (e.transfer_pair_id ? [e.transfer_pair_id] : []));
  const byId = new Map<string, Entry>();
  for (const p of await db.entries.bulkGet(pairIds)) if (p) byId.set(p.id, p);
  const first = entries.reduce((m, e) => (e.date < m ? e.date : m), entries[0]?.date ?? "");
  const start = new Date(`${first}T00:00:00Z`);
  start.setUTCDate(start.getUTCDate() - ONE_OFF_DAYS);
  const history = await db.entries
    .where("date")
    .between(start.toISOString().slice(0, 10), first, true, false)
    .toArray();
  return checkRows(entries, cards, byId, answered, history);
}

/**
 * Every Rent / mortgage payment from a merchant with an extra to principal gets it split off.
 * Runs when Check is shown, so a payment that arrived since is split too.
 */
export async function applyHousingExtras(db: StackdDb, now: Date = new Date()): Promise<number> {
  const extras = ((await db.settings.get(HOUSING_EXTRA))?.value ?? {}) as Record<string, number>;
  const merchants = Object.keys(extras);
  if (merchants.length === 0) return 0;
  const stamp = now.toISOString();
  let n = 0;
  await db.transaction("rw", db.entries, async () => {
    const rows = await db.entries
      .filter(
        (e) =>
          e.category_id === HOUSING &&
          e.direction === "out" &&
          !e.is_transfer &&
          !e.split_parent_id &&
          merchants.includes(merchantOf(e)),
      )
      .toArray();
    const ids = new Set(rows.map((e) => e.id));
    // A payment that already has its Extra on loans part is done.
    const done = new Set(
      (
        await db.entries
          .filter(
            (p) =>
              p.split_parent_id !== null && ids.has(p.split_parent_id) && p.category_id === EXTRA,
          )
          .toArray()
      ).map((p) => p.split_parent_id),
    );
    for (const e of rows) {
      const extra = extras[merchantOf(e)] ?? 0;
      if (extra <= 0 || done.has(e.id) || e.amount_cents <= extra) continue;
      const part: Entry = {
        ...e,
        id: newId(),
        amount_cents: extra,
        category_id: EXTRA,
        split_parent_id: e.id,
        created_at: stamp,
        updated_at: stamp,
      };
      part.fingerprint = undefined;
      // The bank's id stays on the payment; a sync keeps it at the bank's amount minus its parts.
      delete part.provider_txn_id;
      delete part.pending;
      await db.entries.update(e.id, { amount_cents: e.amount_cents - extra, updated_at: stamp });
      await db.entries.add(part);
      n += 1;
    }
  });
  return n;
}

/** Applies one answer and remembers it. `extraCents` is the mortgage's extra to principal. */
export async function applyCheck(
  db: StackdDb,
  row: CheckRow,
  choice: CheckChoice,
  now: Date = new Date(),
  extraCents = 0,
): Promise<void> {
  const stamp = now.toISOString();
  await db.transaction(
    "rw",
    [db.entries, db.merchant_rules, db.settings, db.categories],
    async () => {
      if (row.kind === "invest" && choice === "spent") {
        // Every row of this merchant in Investing moves to Other, and future ones follow.
        const match = tidyName(ruleText(row.entry));
        const same = await db.entries
          .filter(
            (e) =>
              e.category_id === INVESTING &&
              e.direction === "out" &&
              merchantOf(e) === merchantOf(row.entry),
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
      if (row.kind === "card_in") {
        // Paid the card: a transfer, as it stands. A refund: money back on what was bought.
        await db.entries.update(
          row.entry.id,
          choice === "refund_back"
            ? { card_in: "refund", is_transfer: false, category_id: OTHER, updated_at: stamp }
            : { card_in: "payment", updated_at: stamp },
        );
      }
      if (row.kind === "money_in") {
        const change: Partial<Entry> =
          choice === "refund_in"
            ? {
                category_id: refundCategoryOf(
                  row.entry,
                  await db.entries
                    .where("account_id")
                    .equals(row.entry.account_id)
                    .filter((b) => b.direction === "out")
                    .toArray(),
                ),
              }
            : { category_id: OTHER_INCOME };
        await db.entries.update(row.entry.id, { ...change, updated_at: stamp });
      }
      if (row.kind === "housing") {
        await db.categories.update(HOUSING, {
          name: choice === "rent" ? "Rent" : "Mortgage",
          updated_at: stamp,
        });
        if (choice === "mortgage" && extraCents > 0) {
          const extras = ((await db.settings.get(HOUSING_EXTRA))?.value ?? {}) as Record<
            string,
            number
          >;
          await db.settings.put({
            key: HOUSING_EXTRA,
            value: { ...extras, [merchantOf(row.entry)]: extraCents },
            updated_at: stamp,
          });
        }
      }
      if (row.kind === "pay_month") {
        const payers = ((await db.settings.get(PAY_NEXT_MONTH))?.value ?? {}) as Record<
          string,
          boolean
        >;
        await db.settings.put({
          key: PAY_NEXT_MONTH,
          value: { ...payers, [merchantOf(row.entry)]: choice === "next_month" },
          updated_at: stamp,
        });
      }
      const current = ((await db.settings.get(CHECKED))?.value ?? {}) as Record<
        string,
        CheckChoice
      >;
      await db.settings.put({
        key: CHECKED,
        value: { ...current, [row.key]: choice },
        updated_at: stamp,
      });
    },
  );
  if (row.kind === "housing" && choice === "mortgage" && extraCents > 0)
    await applyHousingExtras(db, now);
  if (row.kind === "pay_month") await applyPayMonths(db, now);
}

/**
 * Track it (November 30, 2026): what's usually paid to this merchant a month, from the 90 days
 * up to the row's date (the total ÷ 3, whole cents). A fact from the bank, never a guess at the
 * card's minimum; the person can change it.
 */
export async function usualPaid(db: StackdDb, entry: Entry): Promise<number | null> {
  const start = new Date(`${entry.date}T00:00:00Z`);
  start.setUTCDate(start.getUTCDate() - 89);
  const from = start.toISOString().slice(0, 10);
  const key = merchantOf(entry);
  const paid = await db.entries
    .where("date")
    .between(from, entry.date, true, true)
    .filter(
      (e) => e.direction === "out" && !e.is_transfer && !e.split_parent_id && merchantOf(e) === key,
    )
    .toArray();
  if (paid.length === 0) return null;
  return roundDiv(
    paid.reduce((sum, e) => sum + e.amount_cents, 0),
    3,
  );
}

/**
 * Pay from a payer the person said is for the next month, landing in a month's last days,
 * counts in the next month (`Entry.count_month`); "This month" undoes it for that payer. Runs
 * when Check shows and after an answer, so new pay follows the answer (December 1, 2026).
 */
export async function applyPayMonths(db: StackdDb, now: Date = new Date()): Promise<number> {
  const payers = ((await db.settings.get(PAY_NEXT_MONTH))?.value ?? {}) as Record<string, boolean>;
  if (Object.keys(payers).length === 0) return 0;
  const stamp = now.toISOString();
  let n = 0;
  await db.transaction("rw", db.entries, async () => {
    const rows = await db.entries
      .filter(
        (e) =>
          e.direction === "in" &&
          !e.is_transfer &&
          e.category_id === PAYCHECK &&
          payers[merchantOf(e)] !== undefined &&
          inLastDays(e.date),
      )
      .toArray();
    for (const e of rows) {
      const want = payers[merchantOf(e)] ? nextMonth(e.date) : undefined;
      if (e.count_month === want) continue;
      const { count_month: _old, ...rest } = e;
      await db.entries.put({ ...rest, ...(want ? { count_month: want } : {}), updated_at: stamp });
      n += 1;
    }
  });
  return n;
}
