import "./paycheck.css";
import { Card } from "@stackd/ui";
import { Link } from "react-router";
import { Word } from "../../app/layout/Word.tsx";
import { formatCents, todayIso } from "../../lib/format.ts";
import { PaycheckBars } from "./PaycheckBars.tsx";
import { nextLine, paycheckAmount, paycheckLine } from "./paycheckLines.ts";
import { paycheckWord, usePaycheck } from "./usePaycheck.ts";

/**
 * Home's Paycheck card (owner, December 7, 2026): found in the bank with no setup. The word,
 * what landed, who pays and how often, the last paychecks and the next payday. Hidden until
 * there is a paycheck or Budget's pay.
 */
export function PaycheckHomeCard() {
  const p = usePaycheck(todayIso());
  if (!p) return null;
  const amount = paycheckAmount(p);
  const next = nextLine(p);
  return (
    <Link to="/paycheck" className="card-link" aria-label="Paycheck, open it">
      <Card as="section" aria-labelledby="home-paycheck">
        <p className="sk-card__eyebrow" id="home-paycheck">
          Paycheck
        </p>
        <Word>{paycheckWord(p)}</Word>
        {amount !== null ? (
          <p className="sk-card__hero">
            {formatCents(amount)}{" "}
            <span className="sk-card__hero-unit">
              {p.source === "bank" ? "last paycheck" : "each paycheck"}
            </span>
          </p>
        ) : null}
        <p>{paycheckLine(p)}</p>
        {p.summary ? <PaycheckBars rows={p.summary.recent} /> : null}
        {next ? <p className="pc-line">{next}</p> : null}
      </Card>
    </Link>
  );
}
