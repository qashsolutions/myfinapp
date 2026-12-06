import "./fees.css";

import { buttonClass, Card } from "@stackd/ui";
import { useLiveQuery } from "dexie-react-hooks";
import { useEffect, useId, useState } from "react";
import { Link } from "react-router";
import { ScreenHeader } from "../../app/layout/ScreenHeader.tsx";
import { Word } from "../../app/layout/Word.tsx";
import { useDb } from "../../data/DbProvider.tsx";
import { parseAmount } from "../../engine/bridge.ts";
import { formatCents, todayIso } from "../../lib/format.ts";
import { useLaterPlan } from "../later/useLaterPlan.ts";
import { reachOf } from "../networth/ReachAhead.tsx";
import { useNetWorth } from "../networth/useNetWorth.ts";
import { useFeeCheck } from "./useFeeCheck.ts";

export const FEE_SETTING = "fees.check";

/** A percent typed as "0.85" or "0.85%", in bps through the engine's parse_amount (0.85 → 85). */
async function percentBps(text: string): Promise<number | null> {
  const t = text.replace("%", "").trim();
  if (!t) return null;
  try {
    const bps = await parseAmount(t);
    return bps > 0 && bps <= 50000 ? bps : null;
  } catch {
    return null;
  }
}

const pctText = (bps: number) => `${(bps / 100).toFixed(2)}%`;

/**
 * What fees cost (`/fee-check`, December 5, 2026): the person's investments and retirement from
 * Net worth (or their own number), Later's ages, monthly add and middle rate, and the fee from
 * their statement. Says the fee this year and what it takes by retirement, then what a lower fee
 * would keep, and how to find a lower one. Remembered on this device.
 */
export function FeeCheckScreen() {
  const ids = useId();
  const { db } = useDb();
  const today = todayIso();
  const [plan] = useLaterPlan();
  const worth = useNetWorth(today);
  const invested = worth.summary
    ? (reachOf(worth.summary)[1]?.cents ?? 0) + (reachOf(worth.summary)[2]?.cents ?? 0)
    : 0;
  const saved = useLiveQuery(
    async () => ({ value: (await db.settings.get(FEE_SETTING))?.value ?? null }),
    [db],
  );
  const [feeText, setFeeText] = useState("");
  const [lowerText, setLowerText] = useState("");
  const [balanceText, setBalanceText] = useState("");
  const [feeBps, setFeeBps] = useState<number | null>(null);
  const [lowerBps, setLowerBps] = useState<number | null>(null);
  const [balance, setBalance] = useState(0);
  const [ready, setReady] = useState(false);

  // What was typed last time, once.
  useEffect(() => {
    if (ready || !saved) return;
    const v = saved.value as { fee?: string; lower?: string; balance?: string } | null;
    if (v?.fee) setFeeText(v.fee);
    if (v?.lower) setLowerText(v.lower);
    if (v?.balance) setBalanceText(v.balance);
    setReady(true);
  }, [ready, saved]);

  useEffect(() => {
    let alive = true;
    void (async () => {
      const f = await percentBps(feeText);
      const l = await percentBps(lowerText);
      let b = invested;
      if (balanceText.trim()) {
        try {
          b = await parseAmount(balanceText);
        } catch {
          b = 0;
        }
      }
      if (!alive) return;
      setFeeBps(f);
      setLowerBps(l);
      setBalance(b);
      if (ready)
        await db.settings.put({
          key: FEE_SETTING,
          value: { fee: feeText, lower: lowerText, balance: balanceText },
          updated_at: new Date().toISOString(),
        });
    })();
    return () => {
      alive = false;
    };
  }, [feeText, lowerText, balanceText, invested, ready, db]);

  const check = useFeeCheck(plan ?? null, balance, feeBps, lowerBps);
  const widths = check
    ? {
        no: 100,
        with: check.noFeeCents > 0 ? (check.withFeeCents / check.noFeeCents) * 100 : 0,
      }
    : null;

  return (
    <>
      <ScreenHeader title="What fees cost" back="/net-worth" actions={null} />
      <Card as="section" aria-label="Fee check">
        <Word>{check ? "Fees" : "Check"}</Word>
        <p className="fee-line">
          {check
            ? `${formatCents(check.yearlyCents)} this year · ${formatCents(check.costCents)} by ${check.retireAge}`
            : "Type the fee from your statement."}
        </p>
        {check && widths ? (
          <div className="fee-bars" aria-hidden="true">
            <div className="fee-bars__row">
              <span>No fee</span>
              <span className="fee-bars__track">
                <span
                  className="fee-bars__fill fee-bars__fill--no"
                  style={{ width: `${widths.no}%` }}
                />
              </span>
              <span>{formatCents(check.noFeeCents)}</span>
            </div>
            <div className="fee-bars__row">
              <span>With fee</span>
              <span className="fee-bars__track">
                <span
                  className="fee-bars__fill fee-bars__fill--with"
                  style={{ width: `${widths.with}%` }}
                />
              </span>
              <span>{formatCents(check.withFeeCents)}</span>
            </div>
          </div>
        ) : null}
        {check && check.keepsCents !== null && lowerBps !== null ? (
          <p className="fee-keep">
            At {pctText(lowerBps)} you'd keep {formatCents(check.keepsCents)} more by{" "}
            {check.retireAge}.
          </p>
        ) : null}
        <label className="auth__field" htmlFor={`${ids}-fee`}>
          <span className="auth__label">Yearly fee</span>
          <input
            id={`${ids}-fee`}
            className="auth__input"
            inputMode="decimal"
            placeholder="Like 0.85%"
            value={feeText}
            onChange={(e) => setFeeText(e.target.value)}
          />
        </label>
        <p className="fee-hint">Look for "expense ratio" or "advisory fee".</p>
        <label className="auth__field" htmlFor={`${ids}-lower`}>
          <span className="auth__label">A lower fee to compare</span>
          <input
            id={`${ids}-lower`}
            className="auth__input"
            inputMode="decimal"
            placeholder="Like 0.10%"
            value={lowerText}
            onChange={(e) => setLowerText(e.target.value)}
          />
        </label>
        <label className="auth__field" htmlFor={`${ids}-balance`}>
          <span className="auth__label">Invested today</span>
          <input
            id={`${ids}-balance`}
            className="auth__input"
            inputMode="decimal"
            placeholder={invested > 0 ? formatCents(invested) : "$25,000"}
            value={balanceText}
            onChange={(e) => setBalanceText(e.target.value)}
          />
        </label>
        <p className="fee-hint">
          {balanceText.trim() || invested <= 0
            ? "Your own number."
            : "From Net worth: investments and retirement."}
        </p>
      </Card>
      <Card as="section" aria-label="How to pay less">
        <h2 className="sk-card__title">How to pay less</h2>
        <ul className="fee-steps">
          <li>Ask your plan what each fund costs.</li>
          <li>Look for index funds with low fees.</li>
          <li>Move an old 401(k) you left behind.</li>
          <li>Ask what an adviser's fee pays for.</li>
        </ul>
        <Link to="/insights/later" className={buttonClass({ variant: "secondary", size: "sm" })}>
          Change ages and rates in Later
        </Link>
      </Card>
      <p className="auth__fineprint">
        An illustration, not advice. Uses Later's middle rate. Worked out on this device.
      </p>
    </>
  );
}
