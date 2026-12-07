import { Button, Card } from "@stackd/ui";
import { useNavigate } from "react-router";
import { Word } from "../../app/layout/Word.tsx";
import type { PaycheckYear } from "../../engine/bridge.ts";
import { formatCents, formatCentsTidy, formatDate, formatDay } from "../../lib/format.ts";
import { StubBar } from "./StubCards.tsx";
import { GROUP_NAMES } from "./StubForm.tsx";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const NAMES: Record<string, string> = { take_home: "Take-home", ...GROUP_NAMES };

/**
 * Yearly limits are the IRS's to state (owner, December 7, 2026): a link, never a number or a
 * calculation of ours. Retirement: the 401(k) contribution limits; taxes: Social Security and
 * Medicare withholding, which names the wage base.
 */
export const IRS_RETIREMENT_LIMITS =
  "https://www.irs.gov/retirement-plans/plan-participant-employee/retirement-topics-401k-and-profit-sharing-plan-contribution-limits";
export const IRS_SOCIAL_SECURITY = "https://www.irs.gov/taxtopics/tc751";

function IrsLink({ href, label }: { href: string; label: string }) {
  return (
    <p className="pc-line">
      <a className="auth__link" href={href} target="_blank" rel="noopener noreferrer">
        {label}
      </a>
    </p>
  );
}

/**
 * The year so far (Paycheck P.4): from a PDF stub's year-to-date columns (earned, and each
 * group), else the paychecks this year from the bank.
 */
export function YearCard({ year }: { year: PaycheckYear }) {
  const s = year.from_stub;
  if (!s && year.count === 0) return null;
  return (
    <Card as="div" role="group" aria-label={`${year.year} so far`}>
      <p className="sk-card__eyebrow">{year.year} so far</p>
      <Word>Earned</Word>
      {s ? (
        <>
          <p className="sk-card__hero">
            {formatCentsTidy(s.gross_cents)} <span className="sk-card__hero-unit">earned</span>
          </p>
          <StubBar breakdown={{ ...s, deducted_cents: s.gross_cents - s.net_cents }} />
          <ul className="pc-groups">
            {s.groups.map((g) => (
              <li key={g.group}>
                <span className={`pc-dot pc-part--${g.group}`} aria-hidden="true" />
                <span>{NAMES[g.group]}</span>
                <strong>{formatCents(g.cents)}</strong>
              </li>
            ))}
          </ul>
          <p className="pc-line">From your {formatDay(s.pay_date)} stub.</p>
          <IrsLink href={IRS_SOCIAL_SECURITY} label="Social Security limits on IRS.gov" />
        </>
      ) : (
        <>
          <p className="sk-card__hero">
            {formatCentsTidy(year.take_home_cents)}{" "}
            <span className="sk-card__hero-unit">take-home</span>
          </p>
          <p>
            From {year.count} {year.count === 1 ? "paycheck" : "paychecks"} this year.
          </p>
          <p className="pc-line">A PDF stub adds taxes and the rest.</p>
        </>
      )}
    </Card>
  );
}

/** At most three facts worth knowing, each with one thing to do. Facts, never advice. */
export function WorthKnowing({ year }: { year: PaycheckYear }) {
  const navigate = useNavigate();
  const items: Array<{
    word: string;
    line: string;
    action: string;
    to: string;
    irs?: { href: string; label: string };
  }> = [];
  if (year.extra) {
    const month = MONTHS[Number(year.extra.month.slice(5, 7)) - 1];
    items.push({
      word: "Extra",
      line: `${month} has ${year.extra.paydays} paydays. One more than usual.`,
      action: "Plan it",
      to: "/goals/new",
    });
  }
  if (year.raise)
    items.push({
      word: "Raise",
      line: `Up ${formatCentsTidy(year.raise.change_cents)} since ${formatDate(year.raise.since)}.`,
      action: "Check your budget",
      to: "/budget",
    });
  const saved = year.from_stub?.groups.find((g) => g.group === "retirement");
  if (saved)
    items.push({
      word: "Saved",
      line: `${formatCentsTidy(saved.cents)} to retirement this year.`,
      action: "See net worth",
      to: "/net-worth",
      irs: { href: IRS_RETIREMENT_LIMITS, label: "This year's limits on IRS.gov" },
    });
  if (items.length === 0) return null;
  return (
    <Card as="div" role="group" aria-label="Worth knowing">
      <p className="sk-card__eyebrow">Worth knowing</p>
      <ul className="pc-know">
        {items.slice(0, 3).map((it) => (
          <li key={it.word}>
            <Word>{it.word}</Word>
            <p>{it.line}</p>
            {it.irs ? <IrsLink href={it.irs.href} label={it.irs.label} /> : null}
            <Button variant="secondary" onClick={() => navigate(it.to)}>
              {it.action}
            </Button>
          </li>
        ))}
      </ul>
    </Card>
  );
}
