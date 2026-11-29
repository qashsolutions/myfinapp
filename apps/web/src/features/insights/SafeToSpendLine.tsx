import type { SafeToSpend } from "../../engine/bridge.ts";
import { formatCents, formatDay } from "../../lib/format.ts";

/**
 * The window in plain words, matching the rule's (invariant 53): through the next pay period
 * when two paydays are known, until payday with one, else the forecast's days.
 */
export function safeWindowText(s: SafeToSpend): string {
  if (s.window === "pay_period" && s.payday) return `until ${formatDay(s.payday)}`;
  if (s.window === "payday" && s.payday) return `until payday, ${formatDay(s.payday)}`;
  return `for the next ${s.days} ${s.days === 1 ? "day" : "days"}`;
}

/** "Safe to spend until Nov 14: $412. That's about $29 a day." Short sentences, 8 words at
 * most (owner, November 29, 2026); a pay-period window ends the day before the payday after next. */
export function safeToSpendText(s: SafeToSpend): string {
  const window = safeWindowText(s);
  if (s.safe_cents === 0) return `Nothing extra to spend ${window}. Your cushion is the limit.`;
  return `Safe to spend ${window}: ${formatCents(s.safe_cents)}. That's about ${formatCents(s.per_day_cents)} a day.`;
}

export function SafeToSpendLine({ value }: { value: SafeToSpend | null }) {
  if (!value) return null;
  return (
    <p className="insight__safe" role="status">
      {safeToSpendText(value)}
      <span className="insight__fine"> Your usual spending is already counted.</span>
    </p>
  );
}
