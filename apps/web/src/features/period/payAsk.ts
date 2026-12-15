import { addDays, iso, parseDate } from "@stackd/rules/dates";
import { useLiveQuery } from "dexie-react-hooks";
import { useDb } from "../../data/DbProvider.tsx";
import { type Entry, entriesBetween, PAY_BEFORE_DAYS, type StackdDb } from "../../data/db.ts";
import type { PaycheckRow } from "../../engine/bridge.ts";
import { compareText } from "../../lib/order.ts";
import { saveSetting } from "../bills/debtPlan.ts";
import type { PeriodSpan } from "./period.ts";

/**
 * Pay that lands just before the person's dates (owner, December 14, 2026: "the salary on Nov 28
 * should be treated for Dec 1–15; give the user the flex, get their OK and treat it as such").
 * We ask; only a yes moves it (Entry.count_on = the dates' first day); a no is remembered.
 */
export const PAY_NO_KEY = "period.pay_no";
const PAYCHECK = "cat-paycheck";

/** Money in that is pay: the Paycheck category, or a deposit of the main paycheck's run. */
function isPay(e: Entry, rows: readonly PaycheckRow[]): boolean {
  if (e.direction !== "in" || e.is_transfer || e.not_counted || e.split_parent_id) return false;
  if (e.category_id === PAYCHECK) return true;
  return rows.some((r) => r.date === e.date && r.amount_cents === e.amount_cents);
}

export interface PayAsk {
  /** Pay in the days before the dates, not answered yet: the newest, to ask about. */
  ask: Entry | null;
  /** Pay from before the dates the person said counts in them. */
  moved: Entry[];
  /** Pay on the dates' last days, not answered yet: the newest, asked to count from `after`. */
  askOut: Entry | null;
  /** Pay from the dates' last days the person said counts from `after`. */
  movedOut: Entry[];
  /** The day after the dates. */
  after: string;
}

/**
 * Pay on the last days of the dates (owner, December 15, 2026: "paid Dec 15 for Dec 16–31"): the
 * mirror of the ask above. Pay dated within PAY_BEFORE_DAYS of the day after the dates is asked
 * once ("Count it from Dec 16?"); only a yes moves it (count_on = the day after); a no is
 * remembered in the same list. A calendar month leaves this to Check's "pay for next month".
 */
export function payOutOf(
  inside: readonly Entry[],
  span: Pick<PeriodSpan, "kind" | "start" | "end">,
  rows: readonly PaycheckRow[],
  saidNo: readonly string[],
): Pick<PayAsk, "askOut" | "movedOut" | "after"> {
  const after = iso(addDays(parseDate(span.end), 1));
  const from = iso(addDays(parseDate(after), -PAY_BEFORE_DAYS));
  const pay = inside.filter(
    (e) => compareText(e.date, from) >= 0 && compareText(e.date, span.end) <= 0 && isPay(e, rows),
  );
  const movedOut = pay.filter((e) => e.count_on === after);
  if (span.kind === "month") return { askOut: null, movedOut, after };
  const open = pay
    .filter((e) => !e.count_on && !e.count_month && !saidNo.includes(e.id))
    .sort((a, b) => compareText(b.date, a.date));
  return { askOut: open[0] ?? null, movedOut, after };
}

/** The pay to ask about for these dates, and the pay already moved into them. */
export function payAskOf(
  before: readonly Entry[],
  span: Pick<PeriodSpan, "start" | "end">,
  rows: readonly PaycheckRow[],
  saidNo: readonly string[],
): Pick<PayAsk, "ask" | "moved"> {
  const pay = before.filter((e) => compareText(e.date, span.start) < 0 && isPay(e, rows));
  const moved = pay.filter((e) => e.count_on === span.start);
  const open = pay
    .filter((e) => !e.count_on && !e.count_month && !saidNo.includes(e.id))
    .sort((a, b) => compareText(b.date, a.date));
  return { ask: open[0] ?? null, moved };
}

export function usePayAsk(
  span: Pick<PeriodSpan, "kind" | "start" | "end"> | null,
  rows: readonly PaycheckRow[],
): PayAsk | undefined {
  const { db } = useDb();
  const start = span?.start ?? null;
  const end = span?.end ?? null;
  const data = useLiveQuery(async () => {
    if (!start || !end) return null;
    const from = iso(addDays(parseDate(start), -PAY_BEFORE_DAYS));
    const before = iso(addDays(parseDate(start), -1));
    const entries = await entriesBetween(db, from, before);
    const lastDays = await entriesBetween(
      db,
      iso(addDays(parseDate(end), 1 - PAY_BEFORE_DAYS)),
      end,
    );
    const no = ((await db.settings.get(PAY_NO_KEY))?.value as string[] | undefined) ?? [];
    return { entries, lastDays, no };
  }, [db, start, end]);
  if (!span || !data) return undefined;
  return {
    ...payAskOf(data.entries, span, rows, data.no),
    ...payOutOf(data.lastDays, span, rows, data.no),
  };
}

/** Yes: the pay counts on that day (the dates' first day, or the day after them). */
export async function countPayIn(db: StackdDb, e: Entry, day: string): Promise<void> {
  await db.entries.update(e.id, { count_on: day, updated_at: new Date().toISOString() });
}

/** Undo a yes: back on its own day. */
export async function uncountPay(db: StackdDb, e: Entry): Promise<void> {
  const { count_on: _gone, ...rest } = e;
  await db.entries.put({ ...rest, updated_at: new Date().toISOString() });
}

/** No: not asked again about this deposit. */
export async function keepPayWhereItIs(db: StackdDb, e: Entry): Promise<void> {
  const no = ((await db.settings.get(PAY_NO_KEY))?.value as string[] | undefined) ?? [];
  await saveSetting(db, PAY_NO_KEY, [...no.filter((id) => id !== e.id), e.id].slice(-50));
}
