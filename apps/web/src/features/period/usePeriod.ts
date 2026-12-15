import { useLiveQuery } from "dexie-react-hooks";
import { useDb } from "../../data/DbProvider.tsx";
import type { PaycheckRow } from "../../engine/bridge.ts";
import { usePaychecks } from "../paycheck/usePaycheck.ts";
import {
  PERIOD_KEY,
  type PeriodChoice,
  type PeriodSpan,
  readPeriod,
  resolvePeriod,
} from "./period.ts";

export interface PeriodView {
  /** What the person picked; null until they pick (the default then applies). */
  choice: PeriodChoice | null;
  span: PeriodSpan;
  /** A payday is known from the bank or Budget's pay, so Pay to pay can run. */
  hasPayday: boolean;
  /** The main paycheck's deposits, to know pay that isn't in the Paycheck category. */
  payRows: PaycheckRow[];
}

/** The stretch Home's This month covers; undefined while the setting and paychecks load. */
export function usePeriod(asOf: string): PeriodView | undefined {
  const { db } = useDb();
  const raw = useLiveQuery(
    async () => ({ value: (await db.settings.get(PERIOD_KEY))?.value }),
    [db],
  );
  const paychecks = usePaychecks(asOf);
  if (!raw || !paychecks) return undefined;
  const choice = readPeriod(raw.value);
  // The biggest paycheck sets the period (two jobs: the main one, as the Paycheck card reads it).
  const main = paychecks[0];
  const paydays = main?.paychecks.map((p) => p.date) ?? [];
  const span = resolvePeriod(
    choice,
    asOf,
    paydays,
    main?.next_payday ?? null,
    main?.interval ?? null,
  );
  return {
    choice,
    span,
    hasPayday: paydays.length > 0 || Boolean(main?.next_payday),
    payRows: main?.paychecks ?? [],
  };
}
