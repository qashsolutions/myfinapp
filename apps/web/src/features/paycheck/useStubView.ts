import { useLiveQuery } from "dexie-react-hooks";
import { useEffect, useState } from "react";
import { recordDeletion } from "../../data/backup/snapshot.ts";
import { useDb } from "../../data/DbProvider.tsx";
import { ignoreClosed, type PaySettings, type PayStub, type StackdDb } from "../../data/db.ts";
import {
  EngineError,
  monthlyTakeHome,
  paycheckCompare,
  paycheckStub,
  type StubCompareResult,
  type StubResult,
} from "../../engine/bridge.ts";
import { compareText } from "../../lib/order.ts";
import { PAYCHECK_OK_KEY, type Paycheck } from "./usePaycheck.ts";

export interface StubView {
  /** This employer's stubs, newest pay date first. */
  stubs: PayStub[];
  latest: PayStub | null;
  breakdown: StubResult | null;
  /** The latest deposit is exactly the stub's take-home. */
  same: boolean;
  /** The two newest stubs compared; null with fewer than two. */
  compare: StubCompareResult | null;
  /** A changed paycheck with no stub for it and no "It's fine": ask once. */
  ask: boolean;
  /** Budget's pay differs from the newest stub's take-home (or there is none). */
  offerPay: boolean;
}

/** The newest first: pay date, then when it was added. */
export function newestFirst(a: PayStub, b: PayStub): number {
  return compareText(b.pay_date, a.pay_date) || compareText(b.created_at, a.created_at);
}

export function useStubView(p: Paycheck | null | undefined): StubView | undefined {
  const { db } = useDb();
  const key = p?.employer_key ?? null;
  // Tagged with the employer they were read for, so a list read for another employer (or
  // before the paycheck was known) is never taken for this one's.
  const read = useLiveQuery(
    async () => ({
      key,
      rows: key
        ? (await db.pay_stubs.where("employer").equals(key).toArray()).sort(newestFirst)
        : [],
    }),
    [db, key],
  );
  const stubs = read && read.key === key ? read.rows : undefined;
  const pay = useLiveQuery(
    async () => ((await db.settings.get("pay"))?.value as PaySettings | undefined) ?? null,
    [db],
  );
  const [view, setView] = useState<StubView>();
  useEffect(() => {
    if (!p || !stubs || pay === undefined) return;
    let alive = true;
    void (async () => {
      // Only stubs the rule accepts count: a damaged row (a bad sync, an old copy) is
      // passed over, never shown and never a crash.
      const usable: Array<{ stub: PayStub; breakdown: StubResult }> = [];
      for (const s of stubs) {
        const b = await paycheckStub(s.gross_cents, s.lines).catch((e) => {
          if (e instanceof EngineError) return null;
          throw e;
        });
        if (b) usable.push({ stub: s, breakdown: b });
        if (usable.length === 2) break;
      }
      const latest = usable[0]?.stub;
      const previous = usable[1]?.stub;
      const breakdown = usable[0]?.breakdown ?? null;
      const compare =
        latest && previous
          ? await paycheckCompare(previous, latest, p.interval).catch((e) => {
              if (e instanceof EngineError) return null;
              throw e;
            })
          : null;
      const deposit = p.summary?.latest?.amount_cents ?? null;
      const result: StubView = {
        stubs,
        latest: latest ?? null,
        breakdown,
        same: !!latest && deposit === latest.net_cents,
        compare,
        ask: !!p.summary?.changed && !p.acknowledged,
        offerPay: !!latest && (!pay || pay.amount_cents !== latest.net_cents),
      };
      if (alive) setView(result);
    })().catch(ignoreClosed);
    return () => {
      alive = false;
    };
  }, [p, stubs, pay]);
  return view;
}

/** Remove one stub (the person's own data): gone here, and the backup won't bring it back. */
export async function removeStub(db: StackdDb, id: string): Promise<void> {
  await db.transaction("rw", db.pay_stubs, db.tombstones, async () => {
    await db.pay_stubs.delete(id);
    await recordDeletion(db, "pay_stubs", [id]);
  });
}

/** "It's fine": this changed paycheck is no longer flagged. */
export async function payIsFine(db: StackdDb, entryId: string): Promise<void> {
  await db.settings.put({
    key: PAYCHECK_OK_KEY,
    value: entryId,
    updated_at: new Date().toISOString(),
  });
}

/**
 * The stub's take-home becomes Budget's pay (spec "Paycheck" P.2), on the paycheck's own
 * schedule, so the forecast and Budget read one number.
 */
export async function stubAsPay(db: StackdDb, p: Paycheck, netCents: number): Promise<void> {
  const settings: PaySettings = {
    amount_cents: netCents,
    frequency: p.interval,
    next_payday: p.next_payday,
    monthly_cents: await monthlyTakeHome(netCents, p.interval),
    ...(p.days && (p.interval === "semimonthly" || p.interval === "monthly")
      ? { days: p.days }
      : {}),
  };
  await db.settings.put({ key: "pay", value: settings, updated_at: new Date().toISOString() });
}
