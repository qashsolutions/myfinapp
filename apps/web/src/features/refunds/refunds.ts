import type { Entry, StackdDb } from "../../data/db.ts";
import { compareText } from "../../lib/order.ts";
import { merchantKey } from "../search/dataSearch.ts";

/**
 * Refunds you're waiting for (owner, December 5, 2026): a charge marked "Waiting for a refund"
 * watches for money in from the same merchant on or after the charge's day. Once enough came in
 * it reads Back; past REFUND_NUDGE_DAYS it reads Waiting, so a forgotten return gets a nudge.
 */
/** Days before a refund still missing gets a nudge (signed off by the owner, December 5, 2026). */
export const REFUND_NUDGE_DAYS = 14;

export interface RefundView {
  entry: Entry;
  cents: number;
  /** Money in from the same merchant since the charge, in cents. */
  backCents: number;
  status: "back" | "waiting" | "late";
}

/** Each waiting refund and what came back, oldest first. `daysWaiting` is the engine's count. */
export function refundViews(all: Entry[], daysWaiting: (since: string) => number): RefundView[] {
  const waiting = all.filter((e) => e.refund_wait && e.refund_wait.cents > 0);
  return waiting
    .map((e) => {
      const key = merchantKey(e).toLowerCase();
      const backCents = all
        .filter(
          (x) =>
            x.id !== e.id &&
            x.direction === "in" &&
            !x.is_transfer &&
            compareText(x.date, e.date) >= 0 &&
            merchantKey(x).toLowerCase() === key,
        )
        .reduce((s, x) => s + x.amount_cents, 0);
      const cents = e.refund_wait?.cents ?? 0;
      const status: RefundView["status"] =
        backCents >= cents
          ? "back"
          : daysWaiting(e.refund_wait?.since ?? e.date) >= REFUND_NUDGE_DAYS
            ? "late"
            : "waiting";
      return { entry: e, cents, backCents, status };
    })
    .sort((a, b) => compareText(a.entry.date, b.entry.date) || compareText(a.entry.id, b.entry.id));
}

export async function setRefundWait(
  db: StackdDb,
  id: string,
  wait: { cents: number; since: string } | null,
): Promise<void> {
  await db.entries.update(id, { refund_wait: wait, updated_at: new Date().toISOString() });
}
