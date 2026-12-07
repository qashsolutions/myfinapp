import type { PayStub } from "../../data/db.ts";
import type { PaycheckRow } from "../../engine/bridge.ts";
import { compareText } from "../../lib/order.ts";

/**
 * A paycheck's gross when a stub tells it: the stub for that day, else the newest stub on or
 * before it whose take-home is this paycheck to the cent ("Same as your stub"); else unknown.
 */
export function grossFrom(stubs: PayStub[]): (row: PaycheckRow) => number | null {
  return (row) => {
    const same = stubs.find((s) => s.pay_date === row.date);
    if (same) return same.net_cents === row.amount_cents ? same.gross_cents : null;
    const before = stubs
      .filter((s) => compareText(s.pay_date, row.date) <= 0)
      .sort((a, b) => compareText(b.pay_date, a.pay_date))[0];
    return before && before.net_cents === row.amount_cents ? before.gross_cents : null;
  };
}
