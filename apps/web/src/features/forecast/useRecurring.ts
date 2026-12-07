import { daysInMonthOf } from "@stackd/rules/dates";
import insightsConfig from "@stackd/rules/insights";
import { useLiveQuery } from "dexie-react-hooks";
import { useEffect, useState } from "react";
import { recordDeletion } from "../../data/backup/snapshot.ts";
import { useDb } from "../../data/DbProvider.tsx";
import {
  bankText,
  type Entry,
  ignoreClosed,
  newId,
  type RecurringInterval,
  type RecurringKind,
  type RecurringSeries,
  type StackdDb,
} from "../../data/db.ts";
import {
  addDays,
  addMonths,
  cleanDescription,
  type DetectedSeries,
  detectRecurring,
  merchantKey,
  merchantKeys,
  nextPaydays,
  type SeriesInput,
} from "../../engine/bridge.ts";
import { byLabel, compareText } from "../../lib/order.ts";
import { tidyName } from "../../lib/tidyName.ts";
import { bankRows } from "../entries/splits.ts";
import { ownCardLast4, paysOwnCard } from "../entries/transferRules.ts";
import { intervalText, monthBased, samePrice, stepOf } from "./intervals.ts";

/** The fixed cadences, in the order the bill form offers them (own cadences read `intervalText`). */
export const INTERVAL_LABELS: Record<
  "weekly" | "biweekly" | "monthly" | "quarterly" | "yearly",
  string
> = {
  weekly: "Weekly",
  biweekly: "Every 2 weeks",
  monthly: "Monthly",
  quarterly: "Every 3 months",
  yearly: "Yearly",
};

/** A suggestion's how-often, twice a month included (it is confirmed as one series per day). */
export function suggestionInterval(interval: DetectedSeries["interval"]): string {
  return intervalText(interval);
}

/** A suggestion's own key: its merchant and kind, and its price when it is one of several plans. */
export function suggestionKey(
  s: Pick<DetectedSeries, "payee" | "kind" | "price_band" | "expected_cents">,
): string {
  return `${s.payee}:${s.kind}${s.price_band ? `:${s.expected_cents}` : ""}`;
}

export interface Suggestion extends DetectedSeries {
  /** The merchant text as the user saw it on the latest entry. */
  label: string;
  /** Everyday spending found on a schedule (invariant 52): shown, never offered as a bill. */
  regular: boolean;
}

/**
 * Regular spending (invariant 52, October 29, 2026; config/insights.yaml `regular_spending`,
 * signed off by the owner, October 29, 2026): a weekly or every-2-weeks run of money out whose
 * charges are mostly (more than half) in an everyday category (groceries, dining, transport,
 * shopping by default; the person's own list under Bills → Adjust) is everyday spending on a
 * schedule, not a bill. It is shown for information and never confirmed as it is, so its charges
 * never become fixed or leave typical daily spending. The person's own call on one merchant
 * ("This is a bill" / "This is regular spending") always wins over the categories. Money in and
 * monthly-or-longer runs are always bills.
 */
const REGULAR = (
  insightsConfig as unknown as { regular_spending: { intervals: string[]; categories: string[] } }
).regular_spending;
const REGULAR_INTERVALS = new Set<string>(REGULAR.intervals);
/** The everyday categories until the person picks their own. */
export const DEFAULT_EVERYDAY: readonly string[] = REGULAR.categories;

/** `settings` keys (synced): the person's everyday categories, and their call per merchant. */
export const REGULAR_CATEGORIES_KEY = "bills.regular_categories";
export const REGULAR_CALLS_KEY = "bills.regular_calls";

export type RegularCall = "bill" | "regular";

export interface RegularPrefs {
  categories: Set<string>;
  /** merchant key → the person's call */
  calls: Record<string, RegularCall>;
}

export function readRegularCategories(raw: unknown): Set<string> {
  return new Set(
    Array.isArray(raw) && raw.every((c) => typeof c === "string")
      ? (raw as string[])
      : DEFAULT_EVERYDAY,
  );
}

export function readRegularCalls(raw: unknown): Record<string, RegularCall> {
  const out: Record<string, RegularCall> = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [key, call] of Object.entries(raw as Record<string, unknown>))
    if (call === "bill" || call === "regular") out[key] = call;
  return out;
}

/** The person's everyday categories and calls, live; undefined while reading. */
export function useRegularPrefs(): RegularPrefs | undefined {
  const { db } = useDb();
  return useLiveQuery(async () => {
    const [cats, calls] = await Promise.all([
      db.settings.get(REGULAR_CATEGORIES_KEY),
      db.settings.get(REGULAR_CALLS_KEY),
    ]);
    return {
      categories: readRegularCategories(cats?.value),
      calls: readRegularCalls(calls?.value),
    };
  }, [db]);
}

/** Whether a run can be regular spending at all: money out at a weekly kind of interval. */
export function canBeRegular(s: { kind: string; interval: string }): boolean {
  return s.kind === "bill" && REGULAR_INTERVALS.has(s.interval);
}

export function isRegularSpending(
  s: Pick<DetectedSeries, "kind" | "interval" | "entry_ids" | "payee">,
  byId: Map<string, Pick<Entry, "category_id">>,
  prefs: Pick<RegularPrefs, "categories" | "calls"> = {
    categories: new Set(DEFAULT_EVERYDAY),
    calls: {},
  },
): boolean {
  if (!canBeRegular(s)) return false;
  const call = prefs.calls[s.payee];
  if (call) return call === "regular";
  const everyday = s.entry_ids.filter((id) => {
    const category = byId.get(id)?.category_id;
    return typeof category === "string" && prefs.categories.has(category);
  }).length;
  return everyday * 2 > s.entry_ids.length;
}

export async function saveRegularCategories(db: StackdDb, ids: string[]): Promise<void> {
  await db.settings.put({
    key: REGULAR_CATEGORIES_KEY,
    value: ids,
    updated_at: new Date().toISOString(),
  });
}

/** The person's call on one merchant (its merchant key), or null to go back to the categories. */
export async function setRegularCall(
  db: StackdDb,
  payee: string,
  call: RegularCall | null,
): Promise<void> {
  const key = await merchantKey(payee);
  const now = readRegularCalls((await db.settings.get(REGULAR_CALLS_KEY))?.value);
  if (call === null) delete now[key];
  else now[key] = call;
  await db.settings.put({
    key: REGULAR_CALLS_KEY,
    value: now,
    updated_at: new Date().toISOString(),
  });
}

/** "This is a bill" on regular spending: the person's call is kept and the bill confirmed. */
export async function markAsBill(db: StackdDb, s: Suggestion): Promise<RecurringSeries> {
  await setRegularCall(db, s.payee, "bill");
  return confirmSuggestion(db, { ...s, regular: false });
}

/** "This is regular spending" on a found weekly bill: kept as the person's call. */
export async function markAsRegular(db: StackdDb, s: Suggestion): Promise<void> {
  await setRegularCall(db, s.payee, "regular");
}

/**
 * "This is regular spending" on a confirmed weekly bill: the call is kept and the bill removed
 * (tombstoned, its charges no longer `is_recurring`), so it shows as regular spending again.
 */
export async function billToRegular(db: StackdDb, series: RecurringSeries): Promise<void> {
  await setRegularCall(db, series.payee, "regular");
  await removeSeries(db, series.id);
}

/** Home's "Confirm all" takes only bills due monthly or less often (invariant 52). */
export function inConfirmAll(s: Pick<Suggestion, "kind" | "interval" | "regular">): boolean {
  return s.kind === "bill" && !s.regular && monthBased(s.interval);
}

export function toRecurringEntry(e: Entry) {
  return {
    id: e.id,
    date: e.date,
    amount_cents: e.amount_cents,
    direction: e.direction,
    is_transfer: e.is_transfer,
    payee: bankText(e), // the bank's text, never the person's rename (invariant 47)
  };
}

/**
 * A confirmed series as forecast.upcoming takes it, with the day of the month it is due (invariant
 * 49): the day it was confirmed with, else its next date's day for a series made before.
 */
export function seriesInput(s: RecurringSeries): SeriesInput {
  const input: SeriesInput = {
    id: s.id,
    payee: s.payee,
    kind: s.kind,
    expected_cents: s.expected_cents,
    interval: s.interval,
    next_date: s.next_date,
  };
  if (monthBased(s.interval)) input.day = s.day ?? Number(s.next_date.slice(8, 10));
  return input;
}

/**
 * "Looks recurring, found in your history": bills and income to confirm, the recurring rule
 * over every entry minus the payees the user has already confirmed or dismissed, and minus
 * regular spending (invariant 52), which `useFoundRuns` lists apart. Live with the database.
 */
export function useRecurringSuggestions(asOf: string): Suggestion[] | undefined {
  return useFoundRuns(asOf)?.offered;
}

/** Everything the recurring rule found: what is offered, and regular spending shown apart. */
export function useFoundRuns(
  asOf: string,
): { offered: Suggestion[]; regular: Suggestion[] } | undefined {
  const { db } = useDb();
  const entries = useLiveQuery(() => db.entries.toArray(), [db]);
  const known = useLiveQuery(() => db.recurring_series.toArray(), [db]);
  const prefs = useRegularPrefs();
  const [found, setFound] = useState<{ offered: Suggestion[]; regular: Suggestion[] }>();
  useEffect(() => {
    if (!entries || !known || !prefs) return;
    let alive = true;
    void (async () => {
      const detected = await detectRecurring(bankRows(entries).map(toRecurringEntry), asOf);
      // Stored payees may predate the merchant key: compare keys (one merchant, one key).
      const keys = await merchantKeys(known.map((s) => s.payee));
      const seen = new Map<string, RecurringSeries[]>();
      for (const k of known) {
        const key = `${keys.get(k.payee)}\u0000${k.kind}`;
        seen.set(key, [...(seen.get(key) ?? []), k]);
      }
      // A merchant's plan is known once any row has its merchant; one of two or more plans
      // (price_band) only once a row is within 10% of its price (December 7, 2026).
      const isKnown = (s: DetectedSeries) => {
        const rows = seen.get(`${s.payee}\u0000${s.kind}`) ?? [];
        return s.price_band
          ? rows.some((r) => samePrice(s.expected_cents, r.expected_cents))
          : rows.length > 0;
      };
      const byId = new Map(entries.map((e) => [e.id, e]));
      const ownCard = await paysOwnCardRows(db, detected, byId);
      const fresh = await Promise.all(
        detected
          .filter((s) => !isKnown(s))
          // Paying your own card is moving money, never a bill (invariant 105).
          .filter((s) => !ownCard.has(s.payee))
          .map(async (s) => {
            const latest = byId.get(s.entry_ids[s.entry_ids.length - 1] ?? "");
            return {
              ...s,
              next_date: await rollForward(s, asOf),
              // A name people read, never the bank's ID tail (November 30, 2026).
              label: tidyName(latest?.merchant || s.payee),
              regular: isRegularSpending(s, byId, prefs),
            };
          }),
      );
      if (alive)
        setFound({
          offered: fresh.filter((s) => !s.regular),
          regular: fresh.filter((s) => s.regular),
        });
    })().catch(ignoreClosed);
    return () => {
      alive = false;
    };
  }, [db, entries, known, asOf, prefs]);
  return found;
}

/**
 * A found run's next date on or after today (November 30, 2026; found linking a real bank:
 * "next ~Oct 10" on November 30). Steps whole periods from the date the rule gave, so a
 * month-based run keeps its day; twice a month takes the first of its two days still ahead.
 */
export async function rollForward(
  s: Pick<DetectedSeries, "interval" | "next_date" | "days">,
  today: string,
): Promise<string> {
  if (compareText(s.next_date, today) >= 0) return s.next_date;
  if (s.interval === "semimonthly" && s.days && s.days.length > 0) {
    const [y, m] = today.split("-").map(Number) as [number, number];
    for (const [yy, mm] of [[y, m], m === 12 ? [y + 1, 1] : [y, m + 1]] as const) {
      for (const d of [...s.days].sort((a, b) => a - b)) {
        const day = Math.min(d, daysInMonthOf(yy, mm));
        const iso = `${String(yy).padStart(4, "0")}-${String(mm).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
        if (compareText(iso, today) >= 0) return iso;
      }
    }
    return s.next_date;
  }
  const one = stepOf(s.interval);
  const months = one && "months" in one ? one.months : undefined;
  const days = one && "days" in one ? one.days : undefined;
  for (let k = 1; k <= 520; k++) {
    const next = months
      ? await addMonths(s.next_date, months * k)
      : days
        ? await addDays(s.next_date, days * k)
        : s.next_date;
    if (next === s.next_date) return next;
    if (compareText(next, today) >= 0) return next;
  }
  return s.next_date;
}

/** The payees of runs whose latest row pays one of the person's own cards: words the rules call
 * a transfer, naming another account's card by its last four (invariant 105). */
async function paysOwnCardRows(
  db: StackdDb,
  runs: DetectedSeries[],
  byId: Map<string, Entry>,
): Promise<Set<string>> {
  const out = new Set<string>();
  const candidates: Array<[string, Entry]> = [];
  for (const run of runs) {
    const latest = byId.get(run.entry_ids[run.entry_ids.length - 1] ?? "");
    if (latest?.direction === "out") candidates.push([run.payee, latest]);
  }
  if (candidates.length === 0) return out;
  const { loadCategorizer } = await import("../imports/importFlow.ts");
  const categorize = await loadCategorizer(db);
  for (const [payee, e] of candidates) {
    const text = e.raw_description || bankText(e);
    if (!paysOwnCard(text, await ownCardLast4(db, e.account_id))) continue;
    if ((await categorize(text, "out")).is_transfer_hint) out.add(payee);
  }
  return out;
}

export function useRecurringSeries(
  status?: RecurringSeries["status"],
): RecurringSeries[] | undefined {
  const { db } = useDb();
  return useLiveQuery(async () => {
    const rows = status
      ? await db.recurring_series.where("status").equals(status).toArray()
      : await db.recurring_series.toArray();
    return rows.sort((a, b) => compareText(a.next_date, b.next_date) || byLabel(a.label, b.label));
  }, [db, status]);
}

async function markRecurring(db: StackdDb, ids: string[], value: boolean): Promise<void> {
  const stamp = new Date().toISOString();
  await db.entries.bulkUpdate(
    ids.map((key) => ({ key, changes: { is_recurring: value, updated_at: stamp } })),
  );
}

/**
 * The series rows a suggestion becomes: one row keeping its usual day; twice a month becomes one
 * monthly row per day, each from its own next date after the last one seen (invariant 49).
 */
async function rowsFor(
  s: Suggestion,
  status: RecurringSeries["status"],
  stamp: string,
): Promise<RecurringSeries[]> {
  const base = {
    payee: s.payee,
    label: s.label,
    kind: s.kind,
    expected_cents: s.expected_cents,
    status,
    source: "detected" as const,
    account_id: null,
    ...(s.price_band ? { price_band: true } : {}),
    created_at: stamp,
    updated_at: stamp,
  };
  if (s.interval !== "semimonthly")
    return [{ ...base, id: newId(), interval: s.interval, next_date: s.next_date, day: s.day }];
  const rows: RecurringSeries[] = [];
  for (const day of s.days ?? []) {
    const [next] = await nextPaydays(s.last_date, { kind: "monthly_days", days: [day] }, 1);
    rows.push({ ...base, id: newId(), interval: "monthly", next_date: next ?? s.next_date, day });
  }
  return rows;
}

export async function confirmSuggestion(db: StackdDb, s: Suggestion): Promise<RecurringSeries> {
  // Regular spending is never a bill (invariant 52): no series, no is_recurring marks.
  if (s.regular) throw new Error("regular_spending_is_not_a_bill");
  const rows = await rowsFor(s, "confirmed", new Date().toISOString());
  await db.recurring_series.bulkAdd(rows);
  await markRecurring(db, s.entry_ids, true);
  return rows[0] as RecurringSeries;
}

export async function dismissSuggestion(db: StackdDb, s: Suggestion): Promise<void> {
  // One row is enough to remember the payee, twice a month included.
  const [row] = await rowsFor(s, "dismissed", new Date().toISOString());
  if (row) await db.recurring_series.add(row);
}

export interface SeriesDraft {
  label: string;
  kind: RecurringKind;
  expected_cents: number;
  interval: RecurringInterval;
  next_date: string;
}

export async function addSeries(db: StackdDb, draft: SeriesDraft): Promise<RecurringSeries> {
  const stamp = new Date().toISOString();
  const row: RecurringSeries = {
    id: newId(),
    payee: await cleanDescription(draft.label),
    label: draft.label.trim(),
    kind: draft.kind,
    expected_cents: draft.expected_cents,
    interval: draft.interval,
    next_date: draft.next_date,
    day: dayOf(draft),
    status: "confirmed",
    source: "manual",
    account_id: null,
    created_at: stamp,
    updated_at: stamp,
  };
  await db.recurring_series.add(row);
  return row;
}

/** The day of the month a hand-made series is due: its next date's (monthly and longer only). */
function dayOf(draft: Pick<SeriesDraft, "interval" | "next_date">): number | null {
  return monthBased(draft.interval) ? Number(draft.next_date.slice(8, 10)) : null;
}

export async function updateSeries(db: StackdDb, id: string, draft: SeriesDraft): Promise<void> {
  const row = await db.recurring_series.get(id);
  // A found bill keeps the bank's payee, so a new label never disconnects it from its charges
  // (invariant 47); its usual day stays unless the date or how often changed (invariant 49).
  const kept = row && row.next_date === draft.next_date && row.interval === draft.interval;
  await db.recurring_series.update(id, {
    payee: row?.source === "detected" ? row.payee : await cleanDescription(draft.label),
    label: draft.label.trim(),
    kind: draft.kind,
    expected_cents: draft.expected_cents,
    interval: draft.interval,
    next_date: draft.next_date,
    day: kept ? (row.day ?? dayOf(draft)) : dayOf(draft),
    updated_at: new Date().toISOString(),
  });
}

/**
 * Bills confirmed before series kept their day (invariant 49, October 29, 2026) have none, and
 * one may already have drifted to the 28th. Each such month-based series reads its day once from
 * its own charges: the recurring rule over the bank rows of the same merchant and direction gives
 * the run's most common day (the last day = 31). It is stored, and a next date that drifted off
 * it moves back onto it in its own month (clamped). A series whose charges no longer make a run
 * of the same interval keeps its next date's day. Asked once per series; returns the rows as stored.
 */
export async function backfillSeriesDays(
  db: StackdDb,
  series: RecurringSeries[],
  entries: Entry[],
  asOf: string,
): Promise<RecurringSeries[]> {
  const missing = series.filter((s) => monthBased(s.interval) && s.day == null);
  if (missing.length === 0) return series;
  const rows = bankRows(entries);
  const keys = await merchantKeys([...rows.map(bankText), ...missing.map((s) => s.payee)]);
  const out = new Map<string, RecurringSeries>();
  for (const s of missing) {
    const direction = s.kind === "income" ? "in" : "out";
    const own = rows.filter(
      (e) => e.direction === direction && keys.get(bankText(e)) === keys.get(s.payee),
    );
    const run = (await detectRecurring(own.map(toRecurringEntry), asOf)).find(
      (d) => d.interval === s.interval && d.day !== null,
    );
    // No run of the same interval: its next date's day, so it is asked only once.
    const day = run?.day ?? Number(s.next_date.slice(8, 10));
    const y = Number(s.next_date.slice(0, 4));
    const m = Number(s.next_date.slice(5, 7));
    const due = Math.min(day, daysInMonthOf(y, m));
    const next = `${s.next_date.slice(0, 8)}${String(due).padStart(2, "0")}`;
    const changes = { day, next_date: next, updated_at: new Date().toISOString() };
    await db.recurring_series.update(s.id, changes);
    out.set(s.id, { ...s, ...changes });
  }
  return series.map((s) => out.get(s.id) ?? s);
}

/** Removing a bill forgets it; its entries become ordinary spending again. */
export async function removeSeries(db: StackdDb, id: string): Promise<void> {
  const row = await db.recurring_series.get(id);
  await db.recurring_series.delete(id);
  await recordDeletion(db, "recurring_series", [id]);
  if (!row) return;
  const direction = row.kind === "income" ? "in" : "out";
  const flagged = await db.entries
    .filter((e) => e.is_recurring && e.direction === direction)
    .toArray();
  // One merchant, one key, on the bank's text (invariant 47).
  const payee = await merchantKey(row.payee);
  const keys = await merchantKeys(flagged.map(bankText));
  const ids = flagged.filter((e) => keys.get(bankText(e)) === payee).map((e) => e.id);
  if (ids.length) await markRecurring(db, ids, false);
}
