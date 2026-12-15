import { useLiveQuery } from "dexie-react-hooks";
import { useEffect, useState } from "react";
import { useDb } from "../../data/DbProvider.tsx";
import { counted, ignoreClosed } from "../../data/db.ts";
import { ratioBps } from "../../engine/bridge.ts";
import { compareText } from "../../lib/order.ts";
import { useLookups } from "../entries/useEntries.ts";
import type { HomeView } from "../home/useHome.ts";
import type { MonthView } from "../money/useMonthTotals.ts";
import {
  PARTS,
  type PartCents,
  type PartId,
  type PartTone,
  partsOf,
  partTone,
  readTargets,
  TARGETS_KEY,
  type Targets,
} from "./four.ts";

const PAYCHECK = "cat-paycheck";

interface FourPart {
  id: PartId;
  label: string;
  cents: number;
  /** The part ÷ take-home, through the engine; null when there is nothing to divide by. */
  shareBps: number | null;
  /** Its colour by the person's own range (`partTone`). */
  tone: PartTone;
}

export interface FourView {
  parts: FourPart[];
  /**
   * True when Budget or pay knows take-home. Never money in instead: part of a month's money in
   * can be tiny, and $4,760 of fixed against $272 read as 1750% (December 14, 2026).
   */
  hasPay: boolean;
  /** What the shares are of: a month's take-home, or the pay that landed in the person's dates. */
  base: "take-home" | "pay";
  unsortedCents: number;
  /**
   * Left for fun: the take-home (or pay) less the four parts and what isn't sorted, the same
   * figures the bars show; null without pay.
   */
  leftCents: number | null;
  targets: Targets;
}

function useTargets(): Targets | undefined {
  const { db } = useDb();
  return useLiveQuery(async () => readTargets((await db.settings.get(TARGETS_KEY))?.value), [db]);
}

/** The month's four parts for Home's This month: shares of take-home, dollars until pay is set. */
export function useFourParts(
  home: HomeView,
  today: string,
  /** The stretch This month shows (December 14, 2026); Home's calendar month when not given. */
  period: { month: MonthView; kind: "month" | "pay" | "own" } | null = null,
): FourView | null {
  const lookups = useLookups();
  const targets = useTargets();
  const month = period?.month ?? home.month;
  const totals = month.totals;
  const entries = month.entries;
  const kind = period?.kind ?? "month";
  const jarCents = home.setAside?.set_aside_cents ?? 0;
  const takeHome = home.takeHomeCents;
  const [view, setView] = useState<FourView | null>(null);

  useEffect(() => {
    if (!totals || !entries || !lookups || !targets || !home.ready) return;
    // A calendar month's shares are of take-home; any other stretch's, of the pay that landed in
    // it (a two-week stretch against a month's take-home would read half).
    const payIn = counted(entries)
      // Pay by its category, or pay the person counted in these dates (December 14, 2026).
      .filter(
        (e) =>
          e.direction === "in" &&
          !e.is_transfer &&
          (e.category_id === PAYCHECK || Boolean(e.count_on)),
      )
      .reduce((sum, e) => sum + e.amount_cents, 0);
    const whole =
      kind === "month" ? (takeHome && takeHome > 0 ? takeHome : null) : payIn > 0 ? payIn : null;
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
      const leftCents =
        whole === null
          ? null
          : whole - cents.fixed - cents.savings - cents.investing - cents.guilt - cents.unsorted;
      const parts: FourPart[] = [];
      for (const { id, label } of PARTS) {
        const shareBps = whole === null ? null : await ratioBps(cents[id], whole).catch(() => null);
        parts.push({
          id,
          label,
          cents: cents[id],
          shareBps,
          tone: partTone(id, shareBps, targets[id], leftCents),
        });
      }
      if (!alive) return;
      if (PARTS.every(({ id }) => cents[id] === 0) && cents.unsorted === 0) {
        setView(null);
        return;
      }
      setView({
        parts,
        hasPay: whole !== null,
        base: kind === "month" ? "take-home" : "pay",
        unsortedCents: cents.unsorted,
        leftCents,
        targets,
      });
    })().catch(ignoreClosed);
    return () => {
      alive = false;
    };
  }, [totals, entries, lookups, targets, jarCents, takeHome, today, home.ready, kind]);

  return view;
}
