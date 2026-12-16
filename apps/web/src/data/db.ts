/**
 * The device-side database (docs/spec.md "Where each table lives": statements, receipts,
 * transactions, budgets, goals and every computed result live only here, in IndexedDB).
 *
 * One database per signed-in user, named by the user id, so two people sharing a browser
 * never see each other's data and account deletion (chunk 1.11) is a single deleteDatabase.
 * Money is integer cents; dates are ISO YYYY-MM-DD strings; ids are UUIDs made on the device.
 *
 * Tables arrive with their chunks; this version holds what manual entries need.
 */

import { addDays, iso, parseDate } from "@stackd/rules/dates";
import Dexie, { type EntityTable, type Table } from "dexie";
import { compareText } from "../lib/order.ts";
import { DEFAULT_ACCOUNT, DEFAULT_CATEGORIES } from "./defaults.ts";

export type AccountType = "checking" | "savings" | "credit_card" | "cash";

export interface Account {
  id: string;
  label: string;
  type: AccountType;
  last4: string | null;
  institution: string | null;
  currency: "USD";
  created_at: string;
  /** Phase 3: set while the account is read through a bank connection; cleared on Disconnect. */
  linked?: LinkedRef | null;
  /** A card's payment due day, 1-31 (31 = the month's last day), set by the person on a card
   * that isn't linked; Credit habits derives its due dates from it (October 28, 2026). */
  due_day?: number | null;
  /** The person's word that they pay this card in full each month (a card not linked; owner
   * decision, November 30, 2026): it then never gets the growing-debt alert. Unindexed. */
  pays_in_full?: boolean | null;
}

interface LinkedRef {
  connection_id: string;
  /** The provider's id for this account, so later syncs land in the same place. */
  account_id: string;
}

export type Bucket = "need" | "want" | "save";

export interface Category {
  id: string;
  name: string;
  kind: "expense" | "income";
  bucket: Bucket | null; // income categories have none
  is_default: boolean;
  sort: number;
  /** A built-in category the person hid: out of the pickers, kept on its entries (October 20, 2026). */
  hidden?: boolean;
  /** Set on every change so a rename on one device wins on the other (backups compare it). */
  updated_at?: string;
}

export type Direction = "in" | "out";
type EntrySource = "manual" | "receipt" | "import" | "linked";

export interface Entry {
  id: string;
  date: string; // YYYY-MM-DD, the user's local date
  amount_cents: number; // always positive; `direction` carries the sign
  direction: Direction;
  merchant: string;
  clean_description: string;
  raw_description: string | null; // imports keep the bank's text (chunk 1.3b)
  category_id: string | null;
  account_id: string;
  source: EntrySource;
  receipt_id: string | null; // chunk 1.9
  import_id: string | null; // chunk 1.3b
  fingerprint?: string; // imports and linked rows; unique per account (undefined is not indexed)
  /** Linked accounts (chunk 3.3): the provider's transaction id; an uploaded entry it matched keeps
   * its own id and gains this one, so the two never count twice. */
  provider_txn_id?: string;
  pending?: boolean; // linked only: not posted yet; replaced when the bank posts it
  is_transfer: boolean;
  transfer_pair_id: string | null;
  split_parent_id: string | null;
  is_recurring: boolean;
  /** The person's own note (owner decision, October 19, 2026), at most NOTE_MAX characters. */
  note?: string | null;
  /** Tags group entries across categories, like a trip; at most MAX_TAGS, each case-insensitively unique. */
  tags?: string[];
  /** "Don't count" (October 20, 2026): left out of every spending total, kept in balances and net worth. */
  not_counted?: boolean;
  /** The person named this entry themselves, so a bank sync never puts the bank's text back. */
  renamed?: boolean;
  /** Split bills (invariant 76): `<group id>:<bill id>` on an entry shared in a group (which
   * keeps the person's own share) and on its not-counted "Owed to me" part. */
  split_bill?: string;
  /** Money a friend sent back for a shared bill: "Paid back", never income (invariant 76). */
  paid_back?: boolean;
  /** A payment I sent to settle a split group, added to my spending (S.6, invariant 76):
   * `<group id>:<settlement id>`. Undoing the payment deletes the entry. */
  split_settle?: string;
  /** Its words say transfer (the categoriser's `is_transfer_hint`) but no other side was found:
   * money moved to an account that isn't here, asked about once (November 29, 2026). */
  transfer_hint?: boolean;
  /**
   * When the person ticked it in New entries (owner, December 5, 2026: a reviewed inbox for rows
   * a statement or the bank brought in). Unindexed, so no Dexie version; it syncs with the row.
   */
  /**
   * Money in on a credit card (invariant 143, owner, December 15, 2026: "any money sent to a card
   * is paying off debt, not income or saving"): how it was settled. "payment" a transfer,
   * "refund" money back from a store the card paid, "ask" a payment the person is asked to
   * confirm. Set once; the person's own change afterwards stands. Unindexed, no Dexie version.
   */
  card_in?: "payment" | "refund" | "ask";
  /**
   * Old card debt (owner, December 15, 2026): on a payment into a card, how much of it paid down
   * what the card owed before its first row here, counted only above new spending, until that
   * debt is $0 (`credit.old_debt`). Counted as Paying off cards in Fixed; the rest stays a
   * transfer. Worked out again after every sync (`settleOldCardDebt`); unindexed, no Dexie version.
   */
  old_debt_cents?: number;
  reviewed_at?: string;
  /**
   * Waiting for a refund on this charge (owner, December 5, 2026): how much and since when (a
   * date). Unindexed, so no Dexie version; cleared once the person says it came back.
   */
  refund_wait?: { cents: number; since: string } | null;
  /**
   * December 1, 2026: pay from a month's last days the person said is for the next month counts
   * in that month (YYYY-MM). Not indexed, so no new Dexie version.
   */
  /**
   * The day it counts on, by the person's yes (December 14, 2026): pay that landed just before
   * their dates (Nov 28 for Dec 1 – Dec 31) counts on the dates' first day. Wins over count_month.
   */
  count_on?: string;
  count_month?: string;
  created_at: string;
  updated_at: string;
}

export type ImportFormat = "csv" | "ofx" | "pdf";

export interface StatementImport {
  id: string;
  account_id: string;
  format: ImportFormat;
  template_key: string | null; // PDF templates, fast-follow 2
  file_name: string;
  period_start: string | null;
  period_end: string | null;
  ending_balance_cents: number | null;
  rows_found: number;
  rows_added: number;
  rows_skipped: number;
  file_key: string | null; // files.id while a copy is kept on the device
  /** The file's SHA-256, to know the same file again (November 16, 2026); never the file. */
  file_sha256?: string | null;
  status: "done";
  created_at: string;
}

export type DateFormat = "MDY" | "DMY" | "YMD";
export type SignConvention = "negative_out" | "negative_in";

/** Column indexes into the CSV header row; null when the file has no such column. */
export interface CsvMapping {
  date: number;
  description: number;
  amount: number | null;
  debit: number | null;
  credit: number | null;
  balance: number | null;
  sign: SignConvention;
  date_format: DateFormat;
}

export interface CsvMappingRow {
  account_id: string;
  mapping: CsvMapping;
  updated_at: string;
}

export interface BalanceAnchor {
  id: string;
  account_id: string;
  as_of: string;
  balance_cents: number;
  source: "statement" | "user" | "linked";
  created_at: string;
}

/** "Always put CORNER MKT in Groceries": a user correction that became a rule. */
/** "Rename all like this" (October 20, 2026): entries whose cleaned bank text is `match` show `name`. */
export interface MerchantName {
  id: string;
  match: string;
  name: string;
  created_at: string;
  updated_at: string;
}

/**
 * The person's own subscription kind (October 29, 2026; docs/spec.md "Subscriptions"): picked like
 * a built-in kind. `id` starts with `own-` so it never meets a kind of the table.
 */
export interface OwnSubscriptionKind {
  id: string;
  label: string;
  created_at: string;
  updated_at: string;
}

/**
 * "When a charge says NETFLIX, it's Video streaming" (October 29, 2026): `match` is upper-case
 * like the table's words, `kind` a built-in kind or an own kind's id. Tried before the table.
 */
export interface OwnSubscriptionWord {
  id: string;
  match: string;
  kind: string;
  created_at: string;
  updated_at: string;
}

/**
 * A split group's encrypted blobs as the server last sent them (chunk S.5, November 9, 2026):
 * ciphertext only, opened with the group key when read. Device-only (never synced or exported);
 * opening a group asks the server only for the blobs whose version changed.
 */
export interface SplitBlobCache {
  /** `<group>/<member>/<kind>` */
  id: string;
  group_id: string;
  member_id: string;
  kind: string;
  ciphertext: string;
  version: number;
  updated_at: string;
}

/**
 * "Check first" (spec "Before you pay", owner decision November 8, 2026): one row each time the
 * person ticked both boxes before paying someone in a split group. On the device, in the backup
 * and the export; the server keeps only the warning's version and the time.
 */
export interface SplitPayment {
  id: string;
  group_id: string;
  /** Who was paid, as shown then. */
  to_name: string;
  to_member: string;
  cents: number;
  app: "venmo" | "cashapp" | "paypal";
  handle: string;
  knows_them: true;
  owes_this: true;
  warning_version: string;
  at: string;
  updated_at: string;
}

export interface MerchantRule {
  id: string;
  match: string;
  category_id: string;
  created_at: string;
}

/** Statement files and receipt photos the user chose to keep on the device. */
export interface StoredFile {
  id: string;
  kind: "statement" | "receipt";
  import_id: string | null;
  name: string;
  type: string;
  size: number;
  blob: Blob;
  created_at: string;
}

/** A stored rule result with the rules_version that produced it (docs/spec.md "Proving determinism"). */
export interface ComputedResult {
  id: string; // `${kind}:${as_of}`
  kind: string;
  as_of: string;
  rules_version: string;
  payload: unknown;
  computed_at: string;
}

export type BudgetMethod = "50_30_20" | "zero_based";

/** One budget per month (docs/spec.md data model: budgets, budget_lines). */
export interface Budget {
  id: string;
  month: string; // YYYY-MM
  method: BudgetMethod;
  take_home_cents: number;
  /** The bucket method's own split in bps (October 20, 2026); absent means 50/30/20. */
  split_bps?: { need: number; want: number; save: number } | null;
  created_at: string;
  updated_at: string;
}

export interface BudgetLine {
  id: string;
  budget_id: string;
  category_id: string;
  planned_cents: number;
}

export type PayFrequency = "weekly" | "biweekly" | "semimonthly" | "monthly";

/** Settings → value, for small per-user preferences kept on the device. */
export interface Setting {
  key: string;
  value: unknown;
  updated_at: string;
}

export interface PaySettings {
  amount_cents: number;
  frequency: PayFrequency;
  next_payday: string | null;
  monthly_cents: number;
  /**
   * Twice a month: the two days; monthly: the one day (31 = the last day). Chosen by the person
   * (October 28, 2026); unset on pay saved before then, which keeps its old reading.
   */
  days?: number[] | null;
}

export type GoalKind = "save" | "payoff" | "spend_less" | "habit";
export type GoalStatus = "active" | "reached" | "archived";

/** docs/spec.md data model: goals (one model for jars, payoff, spend less, habit, challenges). */
export interface Goal {
  id: string;
  kind: GoalKind;
  title: string; // "Travel", "Card A", "Dining", "no eating out"
  target_cents: number | null; // save, payoff (starting balance), spend_less (amount to save)
  target_days: number | null; // habit
  label: string | null; // habit: what; spend_less: category name snapshot
  category_id: string | null; // spend_less
  start_date: string;
  end_date: string | null;
  baseline_cents: number | null; // spend_less
  group_id: string | null; // chunk 1.6
  household_id?: string | null; // chunk 1.16: a jar shared with the partner
  // fast-follow 3: custom-goal extras
  cadence?: GoalCadence | null; // how often money is set aside
  per_period_cents?: number | null; // fixed amount per period (the finish date follows)
  is_ongoing?: boolean; // no end and no target: "save $X every period", tracked as a streak
  paused_at?: string | null; // paused: no alerts, the streak holds
  pauses?: Array<{ start: string; end: string | null }>; // every pause, for the streak
  priority?: number | null; // the user's order; lower first
  why_text?: string | null; // the user's own reason, shown on the card
  milestones_bps?: number[]; // checkpoints as basis points of the target (2500 = 25%)
  // October 28, 2026: a save jar that grows over time; target_cents is then its future cost
  grow?: GoalGrow | null;
  // December 9, 2026: "Start over from today": the pace counts from this day (unindexed, no
  // Dexie version). Events before it stay in history and still count toward the amount.
  restarted_at?: string | null;
  // December 9, 2026: What matters to you on Home. The person's priority this jar belongs to
  // (`settings` `priorities`, by id), and "Leave as is" for a jar the person keeps out of them.
  // Both unindexed, no Dexie version; they travel with the row in backups and the export.
  priority_id?: string | null;
  priority_left_as_is?: boolean;
  status: GoalStatus;
  created_at: string;
  updated_at: string;
}

/** A goal that grows (growth.goal_plan): today's cost priced on a date, rising yearly, with the
 * person's own yearly growth rate for what they save. */
interface GoalGrow {
  today_cents: number;
  cost_rise_bps: number;
  return_bps: number;
  priced_on: string; // the day today_cents was today's cost
}

export type GoalCadence = "weekly" | "biweekly" | "monthly" | "payday";
type GoalEventType = "deposit" | "withdrawal" | "balance_update" | "checkin";

export interface GoalEvent {
  id: string;
  goal_id: string;
  date: string;
  type: GoalEventType;
  amount_cents: number | null;
  member_id?: string | null; // chunk 1.16: who added it, on a shared jar (user id)
  created_at: string;
}

/** docs/spec.md data model: goal_milestones. Stamped the first time the device sees one reached. */
export interface GoalMilestone {
  id: string; // `${goal_id}:${bps}`
  goal_id: string;
  bps: number;
  label: string;
  target_cents: number;
  reached_at: string | null;
  /** Syncs newer-wins, so a checkpoint removed and added back outlives the old removal. Rows
   * written before October 28, 2026 have none and count as oldest. */
  updated_at?: string;
}

/** docs/spec.md data model: goal_templates (private; sharing to a group is fast-follow 4). */
export interface GoalTemplate {
  id: string;
  name: string;
  payload: {
    kind: GoalKind;
    title: string;
    target_cents: number | null;
    months: number | null; // deadline as months from creation, or null for none
    cadence: GoalCadence | null;
    per_period_cents: number | null;
    is_ongoing: boolean;
    why_text: string | null;
    milestones_bps: number[];
  };
  created_at: string;
}

/**
 * A row removed on this device, so a sync from another device does not bring it back
 * (chunk 1.16). Every delete path records one through `data/backup/snapshot.recordDeletion`.
 */
export interface Tombstone {
  table: string;
  id: string;
  deleted_at: string;
}

export type RecurringInterval =
  | "weekly"
  | "biweekly"
  | "monthly"
  | "quarterly"
  | "yearly"
  // The person's own cadence (December 7, 2026): every N weeks (1–52) or months (1–24).
  | `weeks:${number}`
  | `months:${number}`;
export type RecurringKind = "bill" | "income";
type RecurringStatus = "suggested" | "confirmed" | "dismissed";

/** docs/spec.md data model: recurring_series (bills and expected income; feeds Upcoming and the forecast). */
export interface RecurringSeries {
  id: string;
  payee: string; // cleaned like a fingerprint ("CITY UTILITIES")
  label: string; // what the user sees ("City Utilities")
  kind: RecurringKind;
  expected_cents: number;
  interval: RecurringInterval;
  next_date: string;
  status: RecurringStatus;
  source: "detected" | "manual";
  account_id: string | null;
  /** The person's call (October 27, 2026): true / false; unset = from the payee's category. */
  subscription?: boolean | null;
  /** The last "Keep it" on the subscription check (October 28, 2026), a date; unset = never. */
  checked_at?: string | null;
  /**
   * The person's own kind for a subscription (October 29, 2026): one of the fixed kinds in
   * keywords.yaml `subscription_kind_names`, or "other" (no kind); unset = from the payee's
   * name. Synced with the row (newer `updated_at` wins), no index, so no new Dexie version.
   */
  subscription_kind?: string | null;
  /**
   * The day of the month a monthly, quarterly or yearly series is due (1–31, 31 = the last day;
   * October 29, 2026, invariant 49), passed to forecast.upcoming so the 31st never drifts to the
   * 28th. No index, so no new Dexie version; unset on series made before, which read their next
   * date's day.
   */
  day?: number | null;
  /**
   * One of two or more plans from one merchant, told apart by price (December 7, 2026): its
   * suggestion is hidden only by a row within 10% of its price. No index, no new Dexie version.
   */
  price_band?: boolean;
  created_at: string;
  updated_at: string;
}

/** docs/spec.md data model: forecasts (one per as_of; the latest is what Home shows). */
export interface ForecastRow {
  id: string; // as_of
  as_of: string;
  rules_version: string;
  lowest_cents: number;
  lowest_date: string;
  shortfall: boolean;
  short_by_cents: number;
  payload: unknown; // the day-by-day projection and its inputs
  computed_at: string;
}

/** "90d", "1y" and "forever" are suggested; "<n>d" is the person's own number of days (1 to 3650). */
export type ReceiptRetention = "90d" | "1y" | "forever" | `${number}d`;
type ReceiptStatus = "pending" | "confirmed";

/**
 * docs/spec.md data model: receipts. The photo is a `files` row (kind "receipt") that stays on
 * the device; `file_id` becomes null when retention removes it and the entry's amount stays.
 * The text read off the photo (fast-follow 6, on the device) is kept with the engine that
 * read it, so a suggestion can be reproduced; both are absent until the user asks.
 */
export interface Receipt {
  id: string;
  entry_id: string | null;
  file_id: string | null;
  status: ReceiptStatus;
  purge_after: string | null; // YYYY-MM-DD, null = keep forever
  purged_at: string | null;
  ocr_text?: string | null;
  ocr_engine_version?: string | null;
  created_at: string;
  updated_at: string;
}

/** docs/spec.md data model: debts (cards and loans the user types in; nothing is moved). */
/** Net worth (owner decision, October 19, 2026). Hand-added items carry their value; rows with
 * source `account` or `debt` only record the person's choices for that account or debt (its
 * Include switch and group), its value is always the live balance. */
export interface NetWorthItem {
  id: string;
  kind: "asset" | "debt";
  group: string;
  label: string;
  value_cents: number | null;
  source: "manual" | "account" | "debt";
  ref_id: string | null;
  included: boolean;
  /**
   * A value read from a document the person uploaded (November 16, 2026): the date the
   * document says it is from, and that it came from one. Unset on values typed by hand. No
   * index, so no new Dexie version; synced and exported with the row.
   */
  as_of?: string | null;
  origin?: "document" | "linked" | null;
  /** December 6, 2026: an investment or retirement account read from a linked bank. */
  linked?: { connection_id: string; account_id: string } | null;
  /** The person's own word for an "Other" kind ("Pension"); unindexed, synced and exported. */
  own_kind?: string | null;
  created_at: string;
  updated_at: string;
}

/**
 * A document whose total went to Net worth (November 16, 2026): the file's name, masked; the
 * date the document gives; what it became. One row per document added, so "Your documents"
 * lists them all; the Net worth item keeps the latest value. Synced and exported.
 */
/**
 * A pay stub (Paycheck P.2, December 7, 2026): gross pay and each line that came out, typed once
 * (or read from a PDF on this device, P.3). Numbers and line names only: never a Social Security
 * number, address or employee id. `employer` is the merchant key of that employer's deposits.
 */
export type PayStubGroup = "taxes" | "retirement" | "health" | "other";

export interface PayStubLine {
  label: string;
  group: PayStubGroup;
  cents: number;
  /** The stub's year to date for this line, when read from a PDF (unindexed). */
  ytd_cents?: number | null;
}

/**
 * An order from a store, read by the Qash Orders browser extension on this computer and handed
 * to this tab (December 7, 2026): when, how much, what was bought. Never a name, an address or
 * the order number (`id` is its hash). `entry_id` is the card charge it was matched to.
 */
export interface RetailOrder {
  id: string;
  store: "amazon";
  ordered_on: string;
  total_cents: number;
  items: Array<{ name: string; cents: number | null }>;
  entry_id: string | null;
  /** Amazon's own words about a return (December 8, 2026): started or refunded; absent before. */
  returned?: "started" | "refunded" | null;
  /** The day on this device a return was first seen; the refund watch counts from it. */
  return_seen_on?: string | null;
  created_at: string;
  updated_at: string;
}

export interface PayStub {
  id: string;
  employer: string;
  pay_date: string;
  gross_cents: number;
  lines: PayStubLine[];
  net_cents: number;
  /** The deposit it was checked against, when there was one. */
  entry_id: string | null;
  source: "typed" | "pdf";
  /** The stub's year-to-date gross and net, when read from a PDF (unindexed, for P.4). */
  ytd_gross_cents?: number | null;
  ytd_net_cents?: number | null;
  created_at: string;
  updated_at: string;
}

export interface DocumentImport {
  id: string;
  file_name: string;
  kind: "asset" | "debt";
  group: string;
  label: string;
  cents: number;
  as_of: string | null;
  /** The person's own word when the kind is Other (unindexed). */
  own_kind?: string | null;
  /** The file's SHA-256, to know the same file again (November 16, 2026); never the file. */
  file_sha256?: string | null;
  net_worth_item_id: string;
  created_at: string;
}

/** One per month (YYYY-MM): the latest total seen that month, for the trend and "since last month". */
export interface NetWorthSnapshot {
  month: string;
  assets_cents: number;
  debts_cents: number;
  net_cents: number;
  rules_version: string;
  updated_at: string;
}

export interface Debt {
  id: string;
  label: string;
  balance_cents: number;
  apr_bps: number; // 2799 = 27.99%
  min_payment_cents: number;
  /** October 29, 2026 (invariant 65): the person said this hand-added debt is that linked card,
   * so the plan counts it once, at the bank's balance. Not indexed, so no new Dexie version. */
  account_id?: string | null;
  /** October 29, 2026: card, loan or other, as the person picked (else from the label). A card
   * takes 0% to 40%, any other debt 0% to 400%. Not indexed, so no new Dexie version. */
  kind?: "card" | "loan" | "other";
  /** November 30, 2026 (Track it): the merchant its payments come to, as Check names it (tidied
   * bank text, upper case), so a card that isn't linked is matched to what's paid to it. Not
   * indexed, so no new Dexie version. */
  payee?: string | null;
  /** November 30, 2026: each balance the person gave, oldest first, for "down $X since …" and
   * the monthly check-in. Not indexed, so no new Dexie version. */
  balances?: Array<{ date: string; cents: number }>;
  /** December 6, 2026: a loan read from a linked bank (mortgage, student, auto, other): which
   * connection and account it came from, its kind, the issuer's next due and payoff dates, and
   * whether the issuer gave no rate (then the person adds it once; never guessed). Not
   * indexed, so no new Dexie version. */
  linked?: { connection_id: string; account_id: string } | null;
  loan_kind?: "mortgage" | "home_equity" | "student" | "auto" | "other";
  rate_missing?: boolean;
  due_date?: string | null;
  payoff_date?: string | null;
  created_at: string;
  updated_at: string;
}

/**
 * Chunk 3.5: a linked card's statement facts from the issuer, keyed by the device account.
 * Refreshed after each sync (pass-through: the server keeps none of it); never synced to
 * backups, since the next pull brings it back.
 */
export interface CardDetail {
  account_id: string;
  statement_balance_cents: number | null;
  statement_date: string | null;
  due_date: string | null;
  minimum_cents: number | null;
  last_payment_cents: number | null;
  last_payment_date: string | null;
  limit_cents: number | null;
  apr_bps: number | null;
  is_overdue: boolean;
  /** Whether the last payment cleared its statement (`credit.carried`, November 29, 2026): a
   * card paid in full isn't debt. Worked out after each sync; unindexed, so no Dexie version. */
  carried?: "paid_in_full" | "carried" | "unknown" | null;
  updated_at: string;
}

/**
 * Every distinct due date seen on a linked card's facts, with what that statement asked for
 * (October 28, 2026; Dexie v17), so Credit habits can look back after `card_details` moves on.
 * In the encrypted backup (newer `updated_at` wins) so the history follows to a new device,
 * and in the export.
 */
export interface CardDueDate {
  id: string; // `${account_id}:${due_date}`
  account_id: string;
  due_date: string;
  statement_balance_cents: number | null;
  minimum_cents: number | null;
  updated_at: string;
}

/** docs/spec.md data model: emergency_fund. Saved comes from the jar; this is the rest. */
export interface EmergencyFund {
  id: "me";
  essentials_cents: number | null; // null = not entered yet (Budget's needs stand in)
  target_months: number; // 1 to 12 (emergency.summary); 3 and 6 are the suggestions
  monthly_plan_cents: number | null;
  updated_at: string;
}

/** Server-bound writes that may have to wait for the network (docs/spec.md `serverQueue.ts`). */
export interface ServerQueueItem {
  id: string; // one row per target, so the latest value wins: "group_progress:<group id>"
  kind: "group_progress";
  payload: { group_id: string; progress_bps: number };
  created_at: string;
  attempts: number;
}

export class StackdDb extends Dexie {
  accounts!: EntityTable<Account, "id">;
  categories!: EntityTable<Category, "id">;
  entries!: EntityTable<Entry, "id">;
  statement_imports!: EntityTable<StatementImport, "id">;
  csv_mappings!: EntityTable<CsvMappingRow, "account_id">;
  balance_anchors!: EntityTable<BalanceAnchor, "id">;
  merchant_rules!: EntityTable<MerchantRule, "id">;
  merchant_names!: EntityTable<MerchantName, "id">;
  own_subscription_kinds!: EntityTable<OwnSubscriptionKind, "id">;
  own_subscription_words!: EntityTable<OwnSubscriptionWord, "id">;
  split_payments!: EntityTable<SplitPayment, "id">;
  split_blobs!: EntityTable<SplitBlobCache, "id">;
  document_imports!: EntityTable<DocumentImport, "id">;
  pay_stubs!: EntityTable<PayStub, "id">;
  retail_orders!: EntityTable<RetailOrder, "id">;
  files!: EntityTable<StoredFile, "id">;
  computed_results!: EntityTable<ComputedResult, "id">;
  budgets!: EntityTable<Budget, "id">;
  budget_lines!: EntityTable<BudgetLine, "id">;
  settings!: EntityTable<Setting, "key">;
  goals!: EntityTable<Goal, "id">;
  goal_events!: EntityTable<GoalEvent, "id">;
  server_queue!: EntityTable<ServerQueueItem, "id">;
  recurring_series!: EntityTable<RecurringSeries, "id">;
  forecasts!: EntityTable<ForecastRow, "id">;
  receipts!: EntityTable<Receipt, "id">;
  debts!: EntityTable<Debt, "id">;
  emergency_fund!: EntityTable<EmergencyFund, "id">;
  tombstones!: Table<Tombstone, [string, string]>; // compound key [table+id]
  goal_milestones!: EntityTable<GoalMilestone, "id">;
  goal_templates!: EntityTable<GoalTemplate, "id">;
  card_details!: EntityTable<CardDetail, "account_id">;
  card_due_dates!: EntityTable<CardDueDate, "id">;
  net_worth_items!: EntityTable<NetWorthItem, "id">;
  net_worth_snapshots!: EntityTable<NetWorthSnapshot, "month">;

  constructor(name: string) {
    super(name);
    this.version(1).stores({
      accounts: "id, type",
      categories: "id, kind, [kind+sort]",
      entries: "id, date, account_id, category_id, [account_id+date], &[account_id+fingerprint]",
    });
    // 1.3b statement import
    this.version(2).stores({
      accounts: "id, type, created_at",
      statement_imports: "id, account_id, created_at",
      csv_mappings: "account_id",
      balance_anchors: "id, account_id, [account_id+as_of]",
      merchant_rules: "id, category_id",
      files: "id, kind, import_id",
    });
    // 1.3c money in & out
    this.version(3).stores({
      computed_results: "id, kind, [kind+as_of]",
    });
    // 1.4 budget
    this.version(4).stores({
      budgets: "id, &month",
      budget_lines: "id, budget_id, [budget_id+category_id]",
      settings: "key",
    });
    // 1.5 goals
    this.version(5).stores({
      goals: "id, kind, status, group_id",
      goal_events: "id, goal_id, [goal_id+date]",
    });
    // 1.6 groups: the only money-adjacent thing that leaves the device is a percentage
    this.version(6).stores({
      server_queue: "id, kind, created_at",
    });
    // 1.7 upcoming + forecast
    this.version(7).stores({
      recurring_series: "id, status, kind, [payee+kind]",
      forecasts: "id, as_of",
    });
    // 1.9 receipts: photos on the device only
    this.version(8).stores({
      receipts: "id, entry_id, file_id, purge_after",
    });
    // 1.10 bills & debt, emergency fund as a jar
    this.version(9).stores({
      debts: "id, apr_bps",
      emergency_fund: "id",
    });
    // 1.16 encrypted sync + couples: deletions remembered, jars shared with a household
    this.version(10).stores({
      goals: "id, kind, status, group_id, household_id",
      tombstones: "[table+id], deleted_at",
    });
    // fast-follow 3: custom-goal extras
    this.version(11).stores({
      goals: "id, kind, status, group_id, household_id, priority",
      goal_milestones: "id, goal_id",
      goal_templates: "id, created_at",
    });
    // Chunk 3.3: linked transactions are found by the provider's id (modified / removed / posted).
    this.version(12).stores({
      entries:
        "id, date, account_id, category_id, provider_txn_id, [account_id+date], &[account_id+fingerprint]",
    });
    // Chunk 3.5: linked cards' statement facts.
    this.version(13).stores({ card_details: "account_id" });
    // Net worth (October 19, 2026): hand-added items and per-account choices, monthly totals.
    this.version(14).stores({
      net_worth_items: "id, source, ref_id",
      net_worth_snapshots: "month",
    });
    // Tags and notes on entries (October 19, 2026): entries are found by tag.
    this.version(15).stores({
      entries:
        "id, date, account_id, category_id, provider_txn_id, *tags, [account_id+date], &[account_id+fingerprint]",
    });
    // Rename all like this (October 20, 2026): names by cleaned bank text.
    this.version(16).stores({ merchant_names: "id, &match" });
    // Credit habits (October 28, 2026): linked cards' due dates as they were seen.
    this.version(17).stores({ card_due_dates: "id, account_id" });
    // Own subscription kinds and words (October 29, 2026): a word once, found by its kind.
    this.version(18).stores({
      own_subscription_kinds: "id",
      own_subscription_words: "id, &match, kind",
    });
    // Split bills (S.4): the Check first confirmations, Me → Payments I confirmed.
    this.version(19).stores({ split_payments: "id, group_id, at" });
    // Split bills at scale (S.5): the group blobs this device already holds.
    this.version(20).stores({ split_blobs: "id, group_id" });
    // Documents into Net worth (November 16, 2026): each one added, for Your documents.
    this.version(21).stores({ document_imports: "id, created_at" });
    // Paycheck (December 7, 2026): pay stubs, typed once or read on this device.
    this.version(22).stores({ pay_stubs: "id, employer, pay_date" });
    // Store orders from the Qash Orders extension (December 7, 2026).
    this.version(23).stores({ retail_orders: "id, ordered_on, entry_id" });
  }
}

export function dbName(userId: string): string {
  return `stackd-${userId}`;
}

const open = new Map<string, StackdDb>();

/** The user's database, opened once per session. */
export function openDb(userId: string): StackdDb {
  let db = open.get(userId);
  if (!db) {
    db = new StackdDb(dbName(userId));
    open.set(userId, db);
  }
  return db;
}

export function closeDb(userId: string): void {
  open.get(userId)?.close();
  open.delete(userId);
}

/**
 * For background work that may outlive the database (sign-out, deletion, test teardown): a
 * closed database is not an error worth reporting; anything else still surfaces.
 */
export function ignoreClosed(error: unknown): void {
  if (error instanceof Error && error.name === "DatabaseClosedError") return;
  throw error;
}

/** Account deletion (chunk 1.11) wipes the device copy with this. */
export async function deleteDb(userId: string): Promise<void> {
  closeDb(userId);
  await Dexie.delete(dbName(userId));
}

/** Idempotent: adds the default categories and the cash account if they are missing. */
export async function seedDefaults(db: StackdDb, now: Date = new Date()): Promise<void> {
  await db.transaction("rw", db.accounts, db.categories, async () => {
    const haveCategories = new Set((await db.categories.toCollection().primaryKeys()) as string[]);
    const missing = DEFAULT_CATEGORIES.filter((c) => !haveCategories.has(c.id));
    if (missing.length) await db.categories.bulkAdd(missing);
    // The old default name, never changed by the person (no `updated_at`), takes the new one.
    const rent = await db.categories.get("cat-rent");
    if (rent && rent.name === "Rent" && !rent.updated_at)
      await db.categories.update("cat-rent", { name: "Rent / mortgage" });
    if (!(await db.accounts.get(DEFAULT_ACCOUNT.id))) {
      await db.accounts.add({ ...DEFAULT_ACCOUNT, created_at: now.toISOString() });
    }
  });
}

export function newId(): string {
  return crypto.randomUUID();
}

/**
 * The entries that count toward spending totals (In / Out / Kept, budgets, categories, insights,
 * the recap, typical spending). "Don't count" entries stay in balances and net worth.
 */
export function counted<T extends { not_counted?: boolean }>(entries: T[]): T[] {
  return entries.filter((e) => !e.not_counted);
}

/**
 * The text a merchant is matched on (invariant 47, October 29, 2026): the bank's own cleaned
 * text, never a name the person gave the entry, so renaming "NETFLIX.COM" to "Netflix" keeps it
 * on its bill, its subscription and its saved name. An entry typed by hand has only its name.
 */
export function bankText(e: Pick<Entry, "clean_description" | "merchant">): string {
  return e.clean_description || e.merchant;
}

/** Entries dated inside [start, end], newest first then newest-created first. */
/** The day an entry counts on: the person's own day, else pay moved to next month on its 1st. */
export function countDay(e: Entry): string {
  return e.count_on ?? (e.count_month ? `${e.count_month}-01` : e.date);
}

/** How far before a stretch pay may land and still be asked to count in it (December 14, 2026). */
export const PAY_BEFORE_DAYS = 7;

/** How far money can be moved to count in another period (December 15, 2026): pay up to two
 * months before the period, or up to a month after it (paid late for it). */
export const COUNT_BEFORE_DAYS = 62;
export const COUNT_AFTER_DAYS = 31;

/**
 * Entries that count in [start, end] (December 1, 2026): by `countDay`, so money the person moved
 * here from up to COUNT_BEFORE_DAYS before or COUNT_AFTER_DAYS after is in, and money moved out
 * is not. One date read (an index on `count_on` made live queries seconds slower). Newest first,
 * like `entriesBetween`.
 */
export async function countedBetween(db: StackdDb, start: string, end: string): Promise<Entry[]> {
  const rows = await entriesBetween(
    db,
    iso(addDays(parseDate(start), -COUNT_BEFORE_DAYS)),
    iso(addDays(parseDate(end), COUNT_AFTER_DAYS)),
  );
  return rows.filter((e) => countDay(e) >= start && countDay(e) <= end);
}

export async function entriesBetween(db: StackdDb, start: string, end: string): Promise<Entry[]> {
  const rows = await db.entries.where("date").between(start, end, true, true).toArray();
  return rows.sort((a, b) =>
    a.date === b.date ? compareText(b.created_at, a.created_at) : compareText(b.date, a.date),
  );
}
