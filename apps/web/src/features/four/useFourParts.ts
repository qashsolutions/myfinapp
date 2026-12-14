import { useLiveQuery } from "dexie-react-hooks";
import { useEffect, useState } from "react";
import { useDb } from "../../data/DbProvider.tsx";
import { counted, ignoreClosed } from "../../data/db.ts";
import { ratioBps } from "../../engine/bridge.ts";
import { compareText } from "../../lib/order.ts";
import { useLookups } from "../entries/useEntries.ts";
import type { HomeView } from "../home/useHome.ts";
import {
  PARTS,
  type PartCents,
  type PartId,
  type PartState,
  partsOf,
  readTargets,
  stateOf,
  TARGETS_KEY,
  type Targets,
} from "./four.ts";

export interface FourPart {
  id: PartId;
  label: string;
  cents: number;
  /** The part ÷ take-home, through the engine; null when there is nothing to divide by. */
  shareBps: number | null;
  state: PartState | null;
}

export interface FourView {
  parts: FourPart[];
  /** "take-home" when Budget or pay knows it, else "money in" this month. */
  of: "take-home" | "money in";
  unsortedCents: number;
  targets: Targets;
}

export function useTargets(): Targets | undefined {
  const { db } = useDb();
  return useLiveQuery(async () => readTargets((await db.settings.get(TARGETS_KEY))?.value), [db]);
}

/** The month's four parts for Home's This month; null until there is money to divide by. */
export function useFourParts(home: HomeView, today: string): FourView | null {
  const lookups = useLookups();
  const targets = useTargets();
  const totals = home.month.totals;
  const entries = home.month.entries;
  const jarCents = home.setAside?.set_aside_cents ?? 0;
  const takeHome = home.takeHomeCents;
  const [view, setView] = useState<FourView | null>(null);

  useEffect(() => {
    if (!totals || !entries || !lookups || !targets || !home.ready) return;
    const whole = takeHome && takeHome > 0 ? takeHome : totals.in_cents;
    if (whole <= 0) {
      setView(null);
      return;
    }
    let alive = true;
    void (async () => {
      const soFar = counted(entries).filter((e) => compareText(e.date, today) <= 0);
      const cents: PartCents = partsOf(
        totals,
        lookups.categories,
        soFar,
        lookups.accounts,
        jarCents,
      );
      const parts: FourPart[] = [];
      for (const { id, label } of PARTS) {
        const shareBps = await ratioBps(cents[id], whole).catch(() => null);
        parts.push({
          id,
          label,
          cents: cents[id],
          shareBps,
          state: shareBps === null ? null : stateOf(shareBps, targets[id]),
        });
      }
      if (alive)
        setView({
          parts,
          of: takeHome && takeHome > 0 ? "take-home" : "money in",
          unsortedCents: cents.unsorted,
          targets,
        });
    })().catch(ignoreClosed);
    return () => {
      alive = false;
    };
  }, [totals, entries, lookups, targets, jarCents, takeHome, today, home.ready]);

  return view;
}
