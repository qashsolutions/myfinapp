import { addDays, iso, parseDate } from "@stackd/rules/dates";
import insightsConfig from "@stackd/rules/insights";
import { useLiveQuery } from "dexie-react-hooks";
import { useEffect, useState } from "react";
import { useDb } from "../../data/DbProvider.tsx";
import { counted, ignoreClosed } from "../../data/db.ts";
import { ageOfMoney } from "../../engine/bridge.ts";

/** The window from versioned config (config/insights.yaml `age_of_money`), never a literal. */
export const AGE_WINDOW: number = (
  insightsConfig as unknown as { age_of_money: { window: number } }
).age_of_money.window;

export interface AgeOfMoney {
  days: number;
  /** The same reading 30 days ago, when there was one. */
  before: number | null;
}

/**
 * Age of money (owner, December 5, 2026, after YNAB): how many days money waited between coming
 * in and being spent, from `insights.age_of_money` over every counted entry that isn't a
 * transfer; and the same 30 days ago, for Up / Down. Null until there is a reading.
 */
export function useAgeOfMoney(today: string): AgeOfMoney | null | undefined {
  const { db } = useDb();
  const entries = useLiveQuery(() => db.entries.toArray(), [db]);
  const [out, setOut] = useState<AgeOfMoney | null | undefined>(undefined);
  useEffect(() => {
    if (!entries) return;
    let alive = true;
    void (async () => {
      const rows = counted(entries)
        .filter((e) => !e.is_transfer)
        .map((e) => ({ date: e.date, amount_cents: e.amount_cents, direction: e.direction }));
      const now = await ageOfMoney(today, rows, AGE_WINDOW);
      const earlier = iso(addDays(parseDate(today), -30));
      const then = await ageOfMoney(earlier, rows, AGE_WINDOW);
      if (alive) setOut(now.days === null ? null : { days: now.days, before: then.days });
    })().catch(ignoreClosed);
    return () => {
      alive = false;
    };
  }, [entries, today]);
  return out;
}
