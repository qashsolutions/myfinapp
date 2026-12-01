import { Card } from "@stackd/ui";
import { Link } from "react-router";
import { formatCents, formatMonthShort, todayIso } from "../../lib/format.ts";
import { useDebtFreePlan } from "../bills/debtPlan.ts";
import type { ForecastView } from "../forecast/useForecast.ts";
import { type PaceLevel, useSpendingPace } from "./useSpendingPace.ts";

/**
 * At a glance (owner, December 1, 2026: "more visual", "are we forewarning proactively?"):
 * three tiles, each an icon, a label and one word, each opening its screen. Overspending risk
 * (this month's pace), Till payday (the forecast), Debt-free (the payoff plan's month).
 */
export function GlanceCard({ forecast }: { forecast: ForecastView }) {
  const today = todayIso();
  const pace = useSpendingPace(today);
  const plan = useDebtFreePlan(today);
  const p = forecast.projection;
  const payday = forecast.needsBalance
    ? { word: "Start", tone: "sub" as const }
    : forecast.payUnknown
      ? { word: "Pay?", tone: "warning" as const }
      : p?.shortfall
        ? { word: "Short", tone: "danger" as const }
        : p
          ? { word: "Covered", tone: "success" as const }
          : null;
  const debt =
    plan === undefined
      ? null
      : plan === null
        ? // Nothing added: never "No debt" (card payments may be going out untracked).
          { word: "None added", tone: "sub" as const }
        : plan.stalled || !plan.debt_free_month
          ? { word: "Stalled", tone: "danger" as const }
          : { word: formatMonthShort(plan.debt_free_month), tone: "a1" as const };
  const risk: Record<
    PaceLevel,
    { word: string; tone: "success" | "warning" | "danger"; icon: string }
  > = {
    low: { word: "Low", tone: "success", icon: "M12 5v14M6 13l6 6 6-6" },
    medium: { word: "Medium", tone: "warning", icon: "M5 12h14M13 6l6 6-6 6" },
    high: { word: "High", tone: "danger", icon: "M12 19V5M6 11l6-6 6 6" },
  };
  if (!pace && !payday && !debt) return null;
  return (
    <Card as="section" aria-labelledby="home-glance" className="glance">
      <h2 className="sr-only" id="home-glance">
        At a glance
      </h2>
      <ul className="glance__tiles">
        {pace ? (
          <li>
            <Link
              to="/money"
              className={`glance__tile tone--${risk[pace.level].tone}`}
              aria-label={`Overspending risk ${risk[pace.level].word}: spent ${formatCents(pace.spentCents)} of ${formatCents(pace.allowedCents)} by today`}
            >
              <Icon path={risk[pace.level].icon} />
              <span className="glance__label">Overspending risk</span>
              <span className="glance__word">{risk[pace.level].word}</span>
              <span className="glance__meta">
                {formatCents(pace.spentCents)} of {formatCents(pace.allowedCents)} by today
              </span>
            </Link>
          </li>
        ) : null}
        {payday ? (
          <li>
            <Link to="/forecast" className={`glance__tile tone--${payday.tone}`}>
              <Icon path="M4 7h16v12H4zM8 3v4M16 3v4M4 11h16" />
              <span className="glance__label">Till payday</span>
              <span className="glance__word">{payday.word}</span>
            </Link>
          </li>
        ) : null}
        {debt ? (
          <li>
            <Link to="/bills?tab=debt" className={`glance__tile tone--${debt.tone}`}>
              <Icon path="M3 6h18v12H3zM3 10h18M7 15h3" />
              <span className="glance__label">Debt-free</span>
              <span className="glance__word">{debt.word}</span>
            </Link>
          </li>
        ) : null}
      </ul>
    </Card>
  );
}

function Icon({ path }: { path: string }) {
  return (
    <span className="glance__icon" aria-hidden="true">
      <svg
        aria-hidden="true"
        width="20"
        height="20"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d={path} />
      </svg>
    </span>
  );
}
