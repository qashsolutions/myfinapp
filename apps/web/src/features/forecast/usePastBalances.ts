import { useLiveQuery } from "dexie-react-hooks";
import { useEffect, useState } from "react";
import { useDb } from "../../data/DbProvider.tsx";
import { type Account, type BalanceAnchor, ignoreClosed } from "../../data/db.ts";
import { startBalance } from "../../engine/bridge.ts";
import { addDaysIso } from "../../lib/dates.ts";
import { compareText } from "../../lib/order.ts";

export type PastDay = { date: string; balance_cents: number };

/**
 * The month so far (December 8, 2026): each day's closing balance from the 1st, or from the
 * anchor's day when it is later, through yesterday. Each is `forecast.start_balance` over the
 * same anchor and the same account's entries useForecast passes, cut at that day, so the line
 * meets today's starting point. Days before the anchor are left out: we don't know them.
 */
export function usePastBalances(
  account: Account | null,
  anchor: BalanceAnchor | null,
  today: string,
  enabled = true,
): PastDay[] | null {
  const { db } = useDb();
  const accountId = account?.id ?? null;
  // Tagged with the account and switch they were read for: Dexie keeps the previous answer for a
  // render, and a past drawn from it was flat at the anchor and ran twice (QA, December 8, 2026).
  const read = useLiveQuery(
    async () => ({
      key: `${accountId}:${enabled}`,
      rows:
        accountId && enabled
          ? await db.entries.where("account_id").equals(accountId).toArray()
          : [],
    }),
    [db, accountId, enabled],
  );
  const entries = read && read.key === `${accountId}:${enabled}` ? read.rows : undefined;
  const [days, setDays] = useState<PastDay[] | null>(null);
  const anchorDate = anchor?.as_of ?? null;
  const anchorCents = anchor?.balance_cents ?? null;

  useEffect(() => {
    if (!enabled || !entries || anchorDate === null || anchorCents === null) {
      setDays(null);
      return;
    }
    let alive = true;
    void (async () => {
      const monthStart = `${today.slice(0, 7)}-01`;
      const first = compareText(anchorDate, monthStart) > 0 ? anchorDate : monthStart;
      const rows = entries.map((e) => ({
        date: e.date,
        amount_cents: e.amount_cents,
        direction: e.direction,
      }));
      const out: PastDay[] = [];
      for (let d = first; alive && compareText(d, today) < 0; d = addDaysIso(d, 1)) {
        const day = d;
        const result = await startBalance(
          { as_of: anchorDate, balance_cents: anchorCents },
          rows.filter((r) => compareText(r.date, day) <= 0),
        );
        if (result.balance_cents !== null)
          out.push({ date: day, balance_cents: result.balance_cents });
      }
      if (alive) setDays(out);
    })().catch(ignoreClosed);
    return () => {
      alive = false;
    };
  }, [enabled, entries, anchorDate, anchorCents, today]);

  return days;
}
