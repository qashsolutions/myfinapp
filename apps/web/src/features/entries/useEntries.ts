import { useLiveQuery } from "dexie-react-hooks";
import { useDb } from "../../data/DbProvider.tsx";
import type { Account, Category, Entry } from "../../data/db.ts";
import { shortAccountName } from "../../lib/accountName.ts";
import { compareText } from "../../lib/order.ts";

export function useRecentEntries(limit: number): Entry[] | undefined {
  const { db } = useDb();
  return useLiveQuery(async () => {
    const rows = await db.entries
      .orderBy("date")
      .reverse()
      .limit(limit * 3)
      .toArray();
    return rows
      .sort((a, b) =>
        a.date === b.date ? compareText(b.created_at, a.created_at) : compareText(b.date, a.date),
      )
      .slice(0, limit);
  }, [db, limit]);
}

export interface Lookups {
  accounts: Map<string, Account>;
  categories: Map<string, Category>;
}

export function useLookups(): Lookups | undefined {
  const { db } = useDb();
  return useLiveQuery(async () => {
    const [accounts, categories] = await Promise.all([
      db.accounts.toArray(),
      db.categories.toArray(),
    ]);
    return {
      accounts: new Map(accounts.map((a) => [a.id, a])),
      categories: new Map(categories.map((c) => [c.id, c])),
    };
  }, [db]);
}

export function accountLabel(a: Account | undefined): string {
  if (!a) return "";
  const name = shortAccountName(a);
  return a.last4 ? `${name} ••${a.last4}` : name;
}
