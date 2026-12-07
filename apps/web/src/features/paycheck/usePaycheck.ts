import insightsConfig from "@stackd/rules/insights";
import { useLiveQuery } from "dexie-react-hooks";
import { useEffect, useState } from "react";
import { useDb } from "../../data/DbProvider.tsx";
import { ignoreClosed, type PaySettings } from "../../data/db.ts";
import {
  detectRecurring,
  nextPaydays,
  type PaycheckConfig,
  type PaycheckSummary,
  paycheckSummary,
} from "../../engine/bridge.ts";
import { tidyName } from "../../lib/tidyName.ts";
import { payScheduleOf } from "../budget/payDays.ts";
import { bankRows } from "../entries/splits.ts";
import { paidHow } from "../forecast/payLine.ts";
import { rollForward, toRecurringEntry } from "../forecast/useRecurring.ts";

/** Thresholds signed off with the design (config/insights.yaml `paycheck`, December 7, 2026). */
export const PAYCHECK_CONFIG = (insightsConfig as unknown as { paycheck: PaycheckConfig }).paycheck;

const PAY_INTERVALS = new Set(["weekly", "biweekly", "semimonthly", "monthly"]);

export interface Paycheck {
  /** "bank": found in the deposits; "budget": only Budget's pay, nothing found yet. */
  source: "bank" | "budget";
  employer: string | null;
  how: string;
  summary: PaycheckSummary | null;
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
export function usePaycheck(asOf: string): Paycheck | null | undefined {
  const { db } = useDb();
  const entries = useLiveQuery(() => db.entries.toArray(), [db]);
  const pay = useLiveQuery(
    async () => ((await db.settings.get("pay"))?.value as PaySettings | undefined) ?? null,
    [db],
  );
  const [found, setFound] = useState<Paycheck | null>();
  useEffect(() => {
    if (!entries || pay === undefined) return;
    let alive = true;
    void (async () => {
      const detected = await detectRecurring(bankRows(entries).map(toRecurringEntry), asOf);
      const run = detected
        .filter((s) => s.kind === "income" && PAY_INTERVALS.has(s.interval))
        .sort((a, b) => b.expected_cents - a.expected_cents)[0];
      let result: Paycheck | null = null;
      if (run) {
        const byId = new Map(entries.map((e) => [e.id, e]));
        const rows = run.entry_ids.flatMap((id) => {
          const e = byId.get(id);
          return e ? [{ date: e.date, amount_cents: e.amount_cents }] : [];
        });
        const latest = byId.get(run.entry_ids[run.entry_ids.length - 1] ?? "");
        result = {
          source: "bank",
          employer: tidyName(latest?.merchant || run.payee),
          how: paidHow(run),
          summary: await paycheckSummary(asOf, rows, run.next_date, PAYCHECK_CONFIG),
          pay_cents: null,
          next_payday: await rollForward(run, asOf),
        };
      } else if (pay) {
        const schedule = payScheduleOf(pay);
        const [next] = schedule ? await nextPaydays(asOf, schedule, 1) : [];
        result = {
          source: "budget",
          employer: null,
          how: HOW[pay.frequency] ?? "paid regularly",
          summary: null,
          pay_cents: pay.amount_cents,
          next_payday: next ?? null,
        };
      }
      if (alive) setFound(result);
    })().catch(ignoreClosed);
    return () => {
      alive = false;
    };
  }, [entries, pay, asOf]);
  return found;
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
  if (s.changed === "down") return "Changed";
  if (s.changed === "up") return "Up";
  return "Paid";
}
