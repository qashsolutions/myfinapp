import type { RecurringInterval } from "../../data/db.ts";

/**
 * The person's own cadence (December 7, 2026, after Monarch's new Recurring): "weeks:N" every N
 * weeks or "months:N" every N months, the limits the rules take (`recurring.custom_interval`).
 * The rules check it again; this is for words on screen and the form.
 */
export const OWN_LIMITS = { weeks: 52, months: 24 } as const;
export type OwnUnit = keyof typeof OWN_LIMITS;

export function ownCadence(interval: string): [OwnUnit, number] | null {
  const m = /^(weeks|months):([1-9][0-9]?)$/.exec(interval);
  if (!m) return null;
  const unit = m[1] as OwnUnit;
  const n = Number(m[2]);
  return n <= OWN_LIMITS[unit] ? [unit, n] : null;
}

export function ownInterval(unit: OwnUnit, n: number): RecurringInterval {
  return `${unit}:${n}`;
}

const STANDARD: Record<string, string> = {
  weekly: "Weekly",
  biweekly: "Every 2 weeks",
  monthly: "Monthly",
  quarterly: "Every 3 months",
  yearly: "Yearly",
  semimonthly: "Twice a month",
};

/** "Every 7 weeks", "Every 2 months", "Every month"; the fixed ones as they always read. */
export function intervalText(interval: string): string {
  const own = ownCadence(interval);
  if (!own) return STANDARD[interval] ?? interval;
  const [unit, n] = own;
  return n === 1 ? `Every ${unit.slice(0, -1)}` : `Every ${n} ${unit}`;
}

/**
 * Whether this version can read a cadence (December 7, 2026): a row synced from a newer device,
 * or damaged, is left out of the forecast, costs and checks rather than stopping them. Bills
 * still lists it, so the person can fix or remove it.
 */
export function readableInterval(interval: unknown): boolean {
  return (
    typeof interval === "string" &&
    (interval in STANDARD || ownCadence(interval) !== null) &&
    interval !== "semimonthly"
  );
}

/** A cadence that keeps a day of the month (the rule's month_based). */
export function monthBased(interval: string): boolean {
  if (interval === "monthly" || interval === "quarterly" || interval === "yearly") return true;
  return ownCadence(interval)?.[0] === "months";
}

/** One step's length: months or days (null for twice a month). */
export function stepOf(interval: string): { months: number } | { days: number } | null {
  const fixed: Record<string, { months: number } | { days: number }> = {
    weekly: { days: 7 },
    biweekly: { days: 14 },
    monthly: { months: 1 },
    quarterly: { months: 3 },
    yearly: { months: 12 },
  };
  if (fixed[interval]) return fixed[interval];
  const own = ownCadence(interval);
  if (!own) return null;
  return own[0] === "weeks" ? { days: 7 * own[1] } : { months: own[1] };
}

/** Within 10% of a price, the rule's own test for one plan (9 × ref ≤ 10 × cents ≤ 11 × ref). */
export function samePrice(cents: number, reference: number): boolean {
  return 9 * reference <= 10 * cents && 10 * cents <= 11 * reference;
}
