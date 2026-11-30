import "../auth/auth.css";
import "../insights/insights.css";

import { Button, Card } from "@stackd/ui";
import { useId, useState } from "react";
import { type Consolidation, consolidation, parseAmount } from "../../engine/bridge.ts";
import { formatCents, todayIso } from "../../lib/format.ts";
import { usePlanDebts } from "./debtPlan.ts";

function monthsText(n: number | null): string {
  if (n === null) return "never at this payment";
  return n === 1 ? "1 month" : `${n} months`;
}

/**
 * "What if I moved these balances?" (fast-follow 8): today's avalanche against one balance at
 * an offer's rates, paying the same each month. The user types the offer they are looking at;
 * the app names no lender or product and recommends nothing (spec hard constraint 6).
 */
export function ConsolidationCalc() {
  const ids = useId();
  const today = todayIso();
  const debts = usePlanDebts()?.debts; // linked cards included, once each (invariant 65)
  const [apr, setApr] = useState("");
  const [fee, setFee] = useState("3");
  const [promoMonths, setPromoMonths] = useState("0");
  const [promoApr, setPromoApr] = useState("0");
  const [payment, setPayment] = useState("");
  const [result, setResult] = useState<Consolidation | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Closed until asked for (November 30, 2026): five fields on Debt payoff were a wall.
  const [open, setOpen] = useState(false);

  const list = debts ?? [];
  const minimums = list.reduce((sum, d) => sum + d.min_payment_cents, 0);

  async function compare() {
    setError(null);
    setResult(null);
    if (!apr.trim()) {
      // Never a dead button: say what's missing and go there.
      setError("Enter the rate after any intro period.");
      document.getElementById(`${ids}-apr`)?.focus();
      return;
    }
    let offer: { apr_bps: number; fee_bps: number; promo_months: number; promo_apr_bps: number };
    let paymentCents: number;
    try {
      offer = {
        apr_bps: await parseAmount(apr), // "11.99" % -> 1199 basis points
        fee_bps: await parseAmount(fee || "0"),
        promo_months: Math.max(0, Math.trunc(Number(promoMonths || "0"))),
        promo_apr_bps: await parseAmount(promoApr || "0"),
      };
      paymentCents = payment ? await parseAmount(payment) : minimums;
    } catch {
      setError("Enter rates like 11.99 and amounts like 450.00.");
      return;
    }
    if (!Number.isFinite(offer.promo_months) || offer.promo_months > 120) {
      setError("Intro months: a whole number up to 120.");
      return;
    }
    if (paymentCents < minimums) {
      setError(`The monthly payment must cover your minimums, ${formatCents(minimums)}.`);
      return;
    }
    setResult(
      await consolidation(
        list.map((d) => ({
          id: d.id,
          label: d.label,
          balance_cents: d.balance_cents,
          apr_bps: d.apr_bps,
          min_payment_cents: d.min_payment_cents,
        })),
        offer,
        paymentCents,
        today,
      ),
    );
  }

  const field = (
    id: string,
    label: string,
    value: string,
    set: (v: string) => void,
    hint: string,
  ) => (
    <label className="auth__field" htmlFor={`${ids}-${id}`}>
      <span className="auth__label">{label}</span>
      <input
        id={`${ids}-${id}`}
        className="auth__input"
        inputMode="decimal"
        value={value}
        placeholder={hint}
        onChange={(e) => set(e.target.value)}
      />
    </label>
  );

  return (
    <Card as="section" aria-labelledby={`${ids}-h`}>
      <h2 className="sk-card__title" id={`${ids}-h`}>
        What if I moved these balances?
      </h2>
      <p className="auth__hint">Got a transfer or loan offer? Compare it here.</p>
      {open ? null : (
        <Button variant="secondary" block onClick={() => setOpen(true)}>
          Compare an offer
        </Button>
      )}
      {open ? (
        <>
          {field("apr", "Rate after any intro period (APR %)", apr, setApr, "e.g. 11.99")}
          {field("fee", "Transfer or setup fee (%)", fee, setFee, "e.g. 3")}
          {field(
            "promo-months",
            "Intro months (0 if none)",
            promoMonths,
            setPromoMonths,
            "e.g. 15",
          )}
          {field("promo-apr", "Intro rate (APR %)", promoApr, setPromoApr, "e.g. 0")}
          {field(
            "payment",
            "Monthly payment",
            payment,
            setPayment,
            `at least ${formatCents(minimums)}`,
          )}
          <Button block onClick={compare}>
            Compare
          </Button>
          {error ? (
            <p className="auth__error" role="alert">
              {error}
            </p>
          ) : null}
          {result ? (
            <div role="status" aria-label="Comparison">
              <ul className="insight__list">
                <li className="insight__row">
                  <span>As they are</span>
                  <strong>
                    {monthsText(result.today.months)}
                    {result.today.interest_cents !== null
                      ? ` · ${formatCents(result.today.interest_cents)} interest`
                      : ""}
                  </strong>
                </li>
                <li className="insight__row">
                  <span>
                    Moved
                    {result.consolidated.fee_cents > 0 ? (
                      <span className="insight__sub">
                        includes a {formatCents(result.consolidated.fee_cents)} fee
                      </span>
                    ) : null}
                  </span>
                  <strong>
                    {monthsText(result.consolidated.months)}
                    {result.consolidated.cost_cents !== null
                      ? ` · ${formatCents(result.consolidated.cost_cents)} interest and fees`
                      : ""}
                  </strong>
                </li>
              </ul>
              {result.saves_cents !== null ? (
                <p className="insight__safe">
                  {result.saves_cents > 0
                    ? `Moving would cost ${formatCents(result.saves_cents)} less.`
                    : result.saves_cents < 0
                      ? `Moving would cost ${formatCents(-result.saves_cents)} more.`
                      : "About the same either way."}
                </p>
              ) : (
                <p className="insight__safe">
                  This payment never clears the balance. Try paying more each month.
                </p>
              )}
              {result.consolidated.balance_after_promo_cents ? (
                <p className="auth__hint">
                  You still owe {formatCents(result.consolidated.balance_after_promo_cents)} after
                  the intro rate.
                </p>
              ) : null}
            </div>
          ) : null}
          <p className="auth__fineprint">
            Example only, not advice or an offer. The lender sets the real rates and fees. A new
            account can change your credit score.
          </p>
        </>
      ) : null}
    </Card>
  );
}
