import { formatCentsTidy, formatDay } from "../../lib/format.ts";
import type { Paycheck } from "./usePaycheck.ts";

/** The one line under the word: what changed, what's late, or who pays and how often. */
export function paycheckLine(p: Paycheck): string {
  const s = p.summary;
  if (s?.missed && s.latest) return `No paycheck since ${formatDay(s.latest.date)}.`;
  if (s?.changed && !p.acknowledged && s.change_cents !== null && s.usual_cents !== null)
    return `${s.changed === "up" ? "Up" : "Down"} ${formatCentsTidy(Math.abs(s.change_cents))} from your usual ${formatCentsTidy(s.usual_cents)}.`;
  return p.employer ? `${p.employer} · ${p.how}` : `Your pay · ${p.how}`;
}

export function paycheckAmount(p: Paycheck): number | null {
  return p.summary?.latest?.amount_cents ?? p.pay_cents;
}

export function nextLine(p: Paycheck): string | null {
  return p.next_payday ? `Next payday ${formatDay(p.next_payday)}` : null;
}

/** Stable keys for paychecks: the date, with "-2", "-3" for more on the same day. */
export function keyed<T extends { date: string }>(rows: T[]): Array<{ row: T; key: string }> {
  const seen = new Map<string, number>();
  return rows.map((row) => {
    const n = (seen.get(row.date) ?? 0) + 1;
    seen.set(row.date, n);
    return { row, key: n === 1 ? row.date : `${row.date}-${n}` };
  });
}
