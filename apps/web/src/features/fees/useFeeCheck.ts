import { useEffect, useState } from "react";
import { growthProjection, pctOf } from "../../engine/bridge.ts";
import type { LaterPlan } from "../later/useLaterPlan.ts";

/**
 * The fee check (owner, December 5, 2026, after Empower's fee analyzer, made ours): what a yearly
 * investment fee costs by the person's retirement age. Later's own growth.projection runs at
 * their middle rate and at that rate less the fee (and less a lower fee to compare, if typed);
 * the gap at retirement is what the fee takes. The yearly cost today is money.pct_of. No new
 * rule, nothing sent. An illustration, not advice.
 */
export interface FeeCheck {
  /** The fee in dollars this year, on today's balance. */
  yearlyCents: number;
  /** At retirement: with no fee, with the fee, and with the lower fee when one was typed. */
  noFeeCents: number;
  withFeeCents: number;
  lowerCents: number | null;
  /** What the fee takes by retirement (no fee − with fee). */
  costCents: number;
  /** What the lower fee keeps by retirement (lower − with fee). */
  keepsCents: number | null;
  retireAge: number;
}

export function useFeeCheck(
  plan: LaterPlan | null,
  balanceCents: number,
  feeBps: number | null,
  lowerBps: number | null,
): FeeCheck | null {
  const [out, setOut] = useState<FeeCheck | null>(null);
  const mid = plan?.rates_bps[1] ?? null;
  const ageNow = plan?.age_now ?? 0;
  const retire = plan?.retire_age ?? 0;
  const monthly = plan?.monthly_cents ?? 0;
  useEffect(() => {
    if (mid === null || feeBps === null || feeBps <= 0 || balanceCents <= 0 || retire <= ageNow) {
      setOut(null);
      return;
    }
    let alive = true;
    void (async () => {
      const withFee = Math.max(0, mid - feeBps);
      const lower = lowerBps !== null && lowerBps < feeBps ? Math.max(0, mid - lowerBps) : null;
      // Ascending, as growth.projection wants: with the fee, the lower fee, then no fee.
      const rates = lower === null ? [withFee, mid] : [withFee, lower, mid];
      const projection = await growthProjection({
        age_now: ageNow,
        retire_age: retire,
        start_cents: balanceCents,
        monthly_cents: monthly,
        rates_bps: rates,
        target_cents: 0,
      });
      const at = projection.at_retirement_cents;
      const withFeeCents = at[0] ?? 0;
      const noFeeCents = at[at.length - 1] ?? 0;
      const lowerCents = lower === null ? null : (at[1] ?? null);
      const yearlyCents = await pctOf(balanceCents, feeBps);
      if (alive)
        setOut({
          yearlyCents,
          noFeeCents,
          withFeeCents,
          lowerCents,
          costCents: noFeeCents - withFeeCents,
          keepsCents: lowerCents === null ? null : lowerCents - withFeeCents,
          retireAge: retire,
        });
    })();
    return () => {
      alive = false;
    };
  }, [mid, ageNow, retire, monthly, balanceCents, feeBps, lowerBps]);
  return out;
}
