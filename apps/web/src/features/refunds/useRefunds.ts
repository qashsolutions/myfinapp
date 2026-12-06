import { useLiveQuery } from "dexie-react-hooks";
import { useEffect, useState } from "react";
import { useDb } from "../../data/DbProvider.tsx";
import { ignoreClosed } from "../../data/db.ts";
import { daysUntil } from "../../engine/bridge.ts";
import { type RefundView, refundViews } from "./refunds.ts";

/** Every refund being waited for, live; the days waited come from the engine. */
export function useRefunds(today: string): RefundView[] | undefined {
  const { db } = useDb();
  const all = useLiveQuery(async () => {
    const entries = await db.entries.toArray();
    return entries.some((e) => e.refund_wait) ? entries : [];
  }, [db]);
  const [views, setViews] = useState<RefundView[] | undefined>(undefined);
  const [days, setDays] = useState<Map<string, number>>(new Map());
  useEffect(() => {
    if (!all) return;
    let alive = true;
    void (async () => {
      const out = new Map<string, number>();
      for (const e of all)
        if (e.refund_wait && !out.has(e.refund_wait.since))
          out.set(e.refund_wait.since, await daysUntil(e.refund_wait.since, today));
      if (!alive) return;
      setDays(out);
      setViews(refundViews(all, (since) => out.get(since) ?? 0));
    })().catch(ignoreClosed);
    return () => {
      alive = false;
    };
  }, [all, today]);
  return views && days ? views : undefined;
}
