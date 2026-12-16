/**
 * Opens the signed-in user's database, seeds defaults, and asks for persistent storage.
 * Mounted inside RequireAuth, so every screen below can `useDb()`.
 */

import { createContext, type ReactNode, useContext, useEffect, useMemo, useState } from "react";
import { useSession } from "../features/auth/useSession.tsx";
import { resortUnsorted } from "../features/entries/resort.ts";
import { todayIso } from "../lib/format.ts";
import { ignoreClosed, openDb, type StackdDb, seedDefaults } from "./db.ts";
import { type PersistenceState, requestPersistence } from "./persist.ts";
import { purgeExpiredReceipts } from "./receipts.ts";

export interface DeviceData {
  db: StackdDb;
  persistence: PersistenceState | "pending";
}

const DbContext = createContext<DeviceData | null>(null);

export function DbProvider({ children }: { children: ReactNode }) {
  const { info } = useSession();
  const userId = info?.user?.id ?? null;
  const [persistence, setPersistence] = useState<PersistenceState | "pending">("pending");
  const [seeded, setSeeded] = useState<string | null>(null);
  const db = useMemo(() => (userId ? openDb(userId) : null), [userId]);

  useEffect(() => {
    if (!db || !userId) return;
    let alive = true;
    void seedDefaults(db)
      .then(async () => {
        if (alive) setSeeded(userId);
        // Receipt photos past their retention date go now, before any screen shows them.
        await purgeExpiredReceipts(db, todayIso()).catch(() => {});
        // Categories that read as one name (case, a plural "s") become one (invariant 127).
        const { mergeSameNames } = await import("../features/categories/categories.ts");
        await mergeSameNames(db).catch(() => {});
        // Rows left unsorted before the keyword table grew get sorted, once per table.
        await resortUnsorted(db).catch(() => {});
        // Money in on a card is a payment or a refund, never income (invariant 143).
        const { settleCardIn, settleCardPayoffs, settleOldCardDebt } = await import(
          "../features/entries/transferRules.ts"
        );
        await settleCardIn(db).catch(() => {});
        // A card linked after its payments: those payments count once (M8).
        await settleCardPayoffs(db).catch(() => {});
        // What a card owed before Qash held it: Paying off cards until $0 (invariant 148).
        await settleOldCardDebt(db).catch(() => {});
        // End-of-month pay the person said is for the next month follows their answer.
        const { applyPayMonths } = await import("../features/money/check.ts");
        await applyPayMonths(db).catch(() => {});
      })
      .catch(ignoreClosed);
    void requestPersistence().then((state) => {
      if (alive) setPersistence(state);
    });
    return () => {
      alive = false;
    };
  }, [db, userId]);

  const value = useMemo<DeviceData | null>(
    () => (db && seeded === userId ? { db, persistence } : null),
    [db, seeded, userId, persistence],
  );
  if (!value) {
    return (
      <p className="sr-only" role="status">
        Opening your data
      </p>
    );
  }
  return <DbContext.Provider value={value}>{children}</DbContext.Provider>;
}

export function useDb(): DeviceData {
  const ctx = useContext(DbContext);
  if (!ctx) throw new Error("useDb must be used inside <DbProvider>");
  return ctx;
}

/** The device's data when there is a signed-in database here, else null (search uses it). */
export function useOptionalDb(): DeviceData | null {
  return useContext(DbContext);
}
