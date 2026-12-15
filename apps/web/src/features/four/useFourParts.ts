import { useLiveQuery } from "dexie-react-hooks";
import { useMemo } from "react";
import { useDb } from "../../data/DbProvider.tsx";
import type { PaycheckRow } from "../../engine/bridge.ts";
import type { MonthView } from "../money/useMonthTotals.ts";
import {
  PARTS,
  type PartId,
  type PartTone,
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
  /** The part ÷ the period's pay, from the engine (`four.view`); null with nothing to divide by. */
  shareBps: number | null;
  /** The same as the person reads it, in tenths of a percent (`four.view` `share_tenths`). */
  shareTenths: number | null;
  /** Its colour by the person's own range (`four.view`). */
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
  const period = usePeriodView(month, today, payRows, periods, targets);

  return useMemo(() => {
    if (!period || !targets) return null;
    const unsorted = partOf(period, "unsorted").cents;
    const parts: FourPart[] = PARTS.map(({ id, label }) => {
      const p = partOf(period, id);
      return {
        id,
        label,
        cents: p.cents,
        shareBps: p.shareBps,
        shareTenths: p.shareTenths,
        tone: p.tone,
      };
    });
    if (parts.every((p) => p.cents === 0) && unsorted === 0) return null;
    return {
      parts,
      hasPay: period.incomeCents > 0,
      unsortedCents: unsorted,
      unsortedInCents: period.unsortedInCents,
      movedToSavingsCents: period.movedToSavingsCents,
      jarCents: period.jarCents,
      leftCents: period.funLeftCents,
      targets,
    };
  }, [period, targets]);
}
