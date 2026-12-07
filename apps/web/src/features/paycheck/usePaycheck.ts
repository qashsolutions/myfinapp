import insightsConfig from "@stackd/rules/insights";
import { useLiveQuery } from "dexie-react-hooks";
import { useEffect, useState } from "react";
import { useDb } from "../../data/DbProvider.tsx";
import { type Entry, ignoreClosed, type PaySettings, type StackdDb } from "../../data/db.ts";
import {
  detectRecurring,
  nextPaydays,
  type PaycheckConfig,
  type PaycheckRow,
  type PaycheckSummary,
  paycheckSummary,
} from "../../engine/bridge.ts";
import { tidyName } from "../../lib/tidyName.ts";
import { payScheduleOf } from "../budget/payDays.ts";
import { bankRows } from "../entries/splits.ts";
import { paidHow } from "../forecast/payLine.ts";
import { rollForward, toRecurringEntry } from "../forecast/useRecurring.ts";

/** `settings` (synced): the deposit whose change the person called fine ("It's fine"). */
export const PAYCHECK_OK_KEY = "paycheck.ok";

/** Thresholds signed off with the design (config/insights.yaml `paycheck`, December 7, 2026). */
export const PAYCHECK_CONFIG = (insightsConfig as unknown as { paycheck: PaycheckConfig }).paycheck;

const PAY_INTERVALS = new Set(["weekly", "biweekly", "semimonthly", "monthly"]);

export type PayInterval = "weekly" | "biweekly" | "semimonthly" | "monthly";

export interface Paycheck {
  /** "bank": found in the deposits; "budget": only Budget's pay, nothing found yet. */
  source: "bank" | "budget";
  /** The employer's merchant key (pay stubs are kept under it); "budget" for Budget's pay. */
  employer_key: string;
  interval: PayInterval;
  /** Twice a month: the two days; monthly: the one day (31 = the last day). */
  days: number[] | null;
  /** The latest deposit's entry, to check a stub against. */
  latest_entry_id: string | null;
  /** A changed paycheck the person said is fine, or has a stub for: no longer flagged. */
  acknowledged: boolean;
  employer: string | null;
  how: string;
  summary: PaycheckSummary | null;
  /** Every paycheck in the run, oldest first (the year so far reads them). */
  paychecks: PaycheckRow[];
  /** Budget's pay per paycheck when nothing was found in the bank. */
  pay_cents: number | null;
  next_payday: string | null;
}

/**
 * The paycheck (December 7, 2026; spec "Paycheck"): the biggest money-in run on a pay schedule
 * that the recurring rule finds in the entries, whatever was confirmed or dismissed before
 * (setting it as pay dismisses its suggestion), else Budget's pay; null when neither exists.
 * Nothing leaves the device.
 */
export function usePaycheck(
  asOf: string,
  employerKey?: string | null,
): Paycheck | null | undefined {
  const all = usePaychecks(asOf);
  if (!all) return undefined;
  return all.find((p) => p.employer_key === employerKey) ?? all[0] ?? null;
}

/**
 * Every employer paying on a schedule (Paycheck P.4: two jobs, December 7, 2026), the
 * biggest paycheck first; Budget's pay alone when none is found; [] with neither.
 */
export function usePaychecks(asOf: string): Paycheck[] | undefined {
  const { db } = useDb();
  const entries = useLiveQuery(() => db.entries.toArray(), [db]);
  const pay = useLiveQuery(
    async () => ((await db.settings.get("pay"))?.value as PaySettings | undefined) ?? null,
    [db],
  );
  const ok = useLiveQuery(
    async () => ((await db.settings.get(PAYCHECK_OK_KEY))?.value as string | undefined) ?? null,
    [db],
  );
  const stubbed = useLiveQuery(
    async () => new Set((await db.pay_stubs.toArray()).map((s) => s.entry_id)),
    [db],
  );
  const [found, setFound] = useState<Paycheck[]>();
  useEffect(() => {
    if (!entries || pay === undefined || ok === undefined || !stubbed) return;
    let alive = true;
    void findPaychecks({ entries, pay, ok, stubbed }, asOf)
      .then((result) => {
        if (alive) setFound(result);
      })
      .catch(ignoreClosed);
    return () => {
      alive = false;
    };
  }, [entries, pay, ok, stubbed, asOf]);
  return found;
}

export interface PaycheckFacts {
  entries: Entry[];
  pay: PaySettings | null;
  ok: string | null;
  stubbed: Set<string | null>;
}

/** What the paychecks are read from, straight from the database (household sharing reads it). */
export async function paycheckFacts(db: StackdDb): Promise<PaycheckFacts> {
  const [entries, pay, ok, stubs] = await Promise.all([
    db.entries.toArray(),
    db.settings.get("pay"),
    db.settings.get(PAYCHECK_OK_KEY),
    db.pay_stubs.toArray(),
  ]);
  return {
    entries,
    pay: (pay?.value as PaySettings | undefined) ?? null,
    ok: (ok?.value as string | undefined) ?? null,
    stubbed: new Set(stubs.map((s) => s.entry_id)),
  };
}

/** The one reading behind `usePaychecks` and Share my paycheck. */
export async function findPaychecks(facts: PaycheckFacts, asOf: string): Promise<Paycheck[]> {
  const { entries, pay, ok, stubbed } = facts;
  const detected = await detectRecurring(bankRows(entries).map(toRecurringEntry), asOf);
  const runs = detected
    .filter((s) => s.kind === "income" && PAY_INTERVALS.has(s.interval))
    .sort((a, b) => b.expected_cents - a.expected_cents);
  const result: Paycheck[] = [];
  const byId = new Map(entries.map((e) => [e.id, e]));
  for (const run of runs) {
    const rows = run.entry_ids.flatMap((id) => {
      const e = byId.get(id);
      return e ? [{ date: e.date, amount_cents: e.amount_cents }] : [];
    });
    const latest = byId.get(run.entry_ids[run.entry_ids.length - 1] ?? "");
    result.push({
      source: "bank",
      employer_key: run.payee,
      interval: run.interval as PayInterval,
      days: run.interval === "semimonthly" ? run.days : run.day ? [run.day] : null,
      latest_entry_id: latest?.id ?? null,
      acknowledged: !!latest && (ok === latest.id || stubbed.has(latest.id)),
      employer: tidyName(latest?.merchant || run.payee),
      how: paidHow(run),
      summary: await paycheckSummary(asOf, rows, run.next_date, PAYCHECK_CONFIG),
      paychecks: rows,
      pay_cents: null,
      next_payday: await rollForward(run, asOf),
    });
  }
  if (result.length === 0 && pay) {
    const schedule = payScheduleOf(pay);
    const [next] = schedule ? await nextPaydays(asOf, schedule, 1) : [];
    result.push({
      source: "budget",
      employer_key: "budget",
      interval: pay.frequency,
      days: pay.days ?? null,
      latest_entry_id: null,
      acknowledged: false,
      employer: null,
      how: HOW[pay.frequency] ?? "paid regularly",
      summary: null,
      paychecks: [],
      pay_cents: pay.amount_cents,
      next_payday: next ?? null,
    });
  }
  return result;
}

const HOW: Record<string, string> = {
  weekly: "paid every week",
  biweekly: "paid every 2 weeks",
  semimonthly: "paid twice a month",
  monthly: "paid monthly",
};

/** The card's one word: Missed (red) before Changed (amber) before Up / Paid (green). */
export function paycheckWord(p: Paycheck): "Missed" | "Changed" | "Up" | "Paid" | "Payday" {
  const s = p.summary;
  if (!s) return "Payday";
  if (s.missed) return "Missed";
  if (s.changed === "down" && !p.acknowledged) return "Changed";
  if (s.changed === "up" && !p.acknowledged) return "Up";
  return "Paid";
}
