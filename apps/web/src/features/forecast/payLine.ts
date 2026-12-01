import { useEffect, useState } from "react";
import { ignoreClosed, type PaySettings, type StackdDb } from "../../data/db.ts";
import { monthlyTakeHome } from "../../engine/bridge.ts";
import { dayName } from "../budget/payDays.ts";
import { dismissSuggestion, type Suggestion } from "./useRecurring.ts";

/**
 * A paycheck found in the statements or the bank, said as a month (owner, November 30, 2026:
 * "most users in the US get paid twice a month"; the month's total is what the person knows):
 * "$5,400.00 a month · paid twice: 15th and last day".
 */
const PAY_FREQUENCY: Record<string, PaySettings["frequency"] | undefined> = {
  weekly: "weekly",
  biweekly: "biweekly",
  semimonthly: "semimonthly",
  monthly: "monthly",
};

/** How it arrives: "paid twice: 15th and last day", "paid every 2 weeks". */
export function paidHow(p: Pick<Suggestion, "interval" | "days" | "day">): string {
  if (p.interval === "semimonthly" && p.days && p.days.length === 2) {
    const [a, b] = p.days.map((d) => dayName(d).toLowerCase());
    return `paid twice: ${a} and ${b}`;
  }
  if (p.interval === "semimonthly") return "paid twice a month";
  if (p.interval === "biweekly") return "paid every 2 weeks";
  if (p.interval === "weekly") return "paid every week";
  if (p.interval === "monthly")
    return p.day ? `paid on the ${dayName(p.day).toLowerCase()}` : "paid monthly";
  return "paid regularly";
}

/** The month's pay through the engine (`budget.monthly_take_home`); null until it answers. */
export function useMonthlyPay(
  p: Pick<Suggestion, "interval" | "expected_cents"> | null,
): number | null {
  const [monthly, setMonthly] = useState<number | null>(null);
  const frequency = p ? PAY_FREQUENCY[p.interval] : undefined;
  const cents = p?.expected_cents ?? null;
  useEffect(() => {
    setMonthly(null);
    if (!frequency || cents === null) return;
    let alive = true;
    monthlyTakeHome(cents, frequency)
      .then((m) => {
        if (alive) setMonthly(m);
      })
      .catch(ignoreClosed);
    return () => {
      alive = false;
    };
  }, [frequency, cents]);
  return monthly;
}

/**
 * "Use it as my pay": the found paycheck becomes Budget's pay (twice a month and monthly keep
 * the days found, invariant 49), and the suggestion is dismissed so the forecast never counts it
 * twice. One place for Home's Found card and Next 30 days (December 1, 2026).
 */
export async function setAsPay(db: StackdDb, paycheck: Suggestion): Promise<void> {
  const frequency = PAY_FREQUENCY[paycheck.interval];
  if (!frequency) return;
  const days =
    frequency === "semimonthly"
      ? paycheck.days
      : frequency === "monthly" && paycheck.day
        ? [paycheck.day]
        : null;
  const settings: PaySettings = {
    amount_cents: paycheck.expected_cents,
    frequency,
    next_payday: paycheck.next_date,
    monthly_cents: await monthlyTakeHome(paycheck.expected_cents, frequency),
    ...(days ? { days } : {}),
  };
  await db.settings.put({ key: "pay", value: settings, updated_at: new Date().toISOString() });
  await dismissSuggestion(db, paycheck);
}

/** The biggest paycheck found on a regular schedule, if any. */
export function foundPaycheck(suggestions: Suggestion[] | undefined): Suggestion | null {
  return (
    (suggestions ?? [])
      .filter((s) => s.kind === "income" && PAY_FREQUENCY[s.interval])
      .sort((a, b) => b.expected_cents - a.expected_cents)[0] ?? null
  );
}
