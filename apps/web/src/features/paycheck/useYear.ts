import { useEffect, useState } from "react";
import type { PayStub } from "../../data/db.ts";
import { type PaycheckYear, paycheckYear } from "../../engine/bridge.ts";
import { PAYCHECK_CONFIG, type Paycheck } from "./usePaycheck.ts";

/** The year so far and Worth knowing for one employer (Paycheck P.4), through the engine. */
export function useYear(
  p: Paycheck | null | undefined,
  latest: PayStub | null | undefined,
  asOf: string,
): PaycheckYear | null | undefined {
  const [year, setYear] = useState<PaycheckYear | null>();
  useEffect(() => {
    if (!p || latest === undefined) return;
    let alive = true;
    paycheckYear(asOf, p.paychecks, latest, p.interval, p.next_payday, PAYCHECK_CONFIG)
      .then((y) => {
        if (alive) setYear(y);
      })
      // A stored stub the rule refuses hides the year; it never breaks the screen.
      .catch(() => {
        if (alive) setYear(null);
      });
    return () => {
      alive = false;
    };
  }, [p, latest, asOf]);
  return year;
}
