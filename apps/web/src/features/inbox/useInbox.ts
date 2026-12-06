import { useLiveQuery } from "dexie-react-hooks";
import { useEffect, useState } from "react";
import { useDb } from "../../data/DbProvider.tsx";
import { ignoreClosed } from "../../data/db.ts";
import { type InboxItem, inboxItems, inboxSince } from "./inbox.ts";

/** The inbox, live with the database; undefined while loading. */
export function useInbox(): InboxItem[] | undefined {
  const { db } = useDb();
  const [since, setSince] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    void inboxSince(db)
      .then((s) => {
        if (alive) setSince(s);
      })
      .catch(ignoreClosed);
    return () => {
      alive = false;
    };
  }, [db]);
  return useLiveQuery(
    async () =>
      since
        ? inboxItems(
            await db.entries.toArray(),
            since,
            await db.recurring_series.where("status").equals("confirmed").toArray(),
          )
        : undefined,
    [db, since],
  );
}
