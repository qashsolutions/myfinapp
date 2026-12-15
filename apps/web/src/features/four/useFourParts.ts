import { useLiveQuery } from "dexie-react-hooks";
import { useEffect, useState } from "react";
import { useDb } from "../../data/DbProvider.tsx";
import { ignoreClosed } from "../../data/db.ts";
import { type PaycheckRow, ratioBps } from "../../engine/bridge.ts";
import type { MonthView } from "../money/useMonthTotals.ts";
import {
  PARTS,
  type PartId,
  type PartTone,
  partTone,
  readTargets,
  TARGETS_KEY,
  type Targets,
} from "./four.ts";
import { partOf } from "./periodView.ts";
import { usePeriodView } from "./usePeriodView.ts";

interface FourPart {
  id: PartId;
  label: string;
  cents: number;
  /** The part ÷ the period's pay, through the engine; null when there is nothing to divide by. */
  shareBps: number | null;
  /** Its colour by the person's own range (`partTone`). */
  tone: PartTone;
}

export interface FourView {
  parts: FourPart[];
  /** True when pay or income is assigned to the period: the shares' base. */
  hasPay: boolean;
  unsortedCents: number;
  /** Money in with no category that isn't pay: asked about in Check, not in the base. */
  unsortedInCents: number;
  /** Moved into the person's own savings accounts: transfers, shown apart from the parts. */
  movedToSavingsCents: number;
  /** New money into jars in these dates: a split of Kept. */
  jarCents: number;
  /**
   * Left for fun: the period's pay less everything out (the four and what isn't sorted), the
   * same figures the bars show; null without pay.
   */
  leftCents: number | null;
  targets: Targets;
}

function useTargets(): Targets | undefined {
  const { db } = useDb();
  return useLiveQuery(async () => readTargets((await db.settings.get(TARGETS_KEY))?.value), [db]);
}

/**
 * Your four for the dates This month shows (owner, December 15, 2026): each part's share of the
 * pay assigned to those dates (pay the person moved in included), from the one calculation.
 */
export function useFourParts(
  month: MonthView,
  today: string,
  payRows: readonly PaycheckRow[] = [],
  periods: Array<{ start: string; end: string }> | null = null,
): FourView | null {
  const targets = useTargets();
  const period = usePeriodView(month, today, payRows, periods);
  const [view, setView] = useState<FourView | null>(null);

  useEffect(() => {
    if (!period || !targets) return;
    let alive = true;
    void (async () => {
      const base = period.incomeCents > 0 ? period.incomeCents : null;
      const unsorted = partOf(period, "unsorted").cents;
      const leftCents = base === null ? null : base - period.outCents;
      const parts: FourPart[] = [];
      for (const { id, label } of PARTS) {
        const cents = partOf(period, id).cents;
        const shareBps = base === null ? null : await ratioBps(cents, base).catch(() => null);
        parts.push({
          id,
          label,
          cents,
          shareBps,
          tone: partTone(id, shareBps, targets[id], leftCents),
        });
      }
      if (!alive) return;
      if (parts.every((p) => p.cents === 0) && unsorted === 0) {
        setView(null);
        return;
      }
      setView({
        parts,
        hasPay: base !== null,
        unsortedCents: unsorted,
        unsortedInCents: period.unsortedInCents,
        movedToSavingsCents: period.movedToSavingsCents,
        jarCents: period.jarCents,
        leftCents,
        targets,
      });
    })().catch(ignoreClosed);
    return () => {
      alive = false;
    };
  }, [period, targets]);

  return view;
}
