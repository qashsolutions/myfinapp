import "../networth/networth.css";

import { Card } from "@stackd/ui";
import { Link } from "react-router";
import { Word } from "../../app/layout/Word.tsx";
import { formatCents, todayIso } from "../../lib/format.ts";
import { Sparkline } from "../networth/accountTrends.tsx";
import { WorthBars } from "../networth/NetWorthScreen.tsx";
import { useNetWorth } from "../networth/useNetWorth.ts";

/**
 * Home's top card (owner, December 6, 2026: "lead with net worth"): what you're worth and how
 * it moved since last month, opening Your money. Light on purpose: the net worth summary and
 * its kept monthly snapshots only; the full history is on the screen.
 */
export function WorthHomeCard() {
  const worth = useNetWorth(todayIso());
  if (worth.loading) return null;
  const net = worth.summary?.net_cents ?? 0;
  const has = worth.rows.some((r) => r.included && (r.valueCents ?? 0) !== 0);
  const before = worth.history.length >= 2 ? worth.history[worth.history.length - 2] : null;
  const change = before ? net - before.net_cents : null;
  return (
    <Link to="/your-money" className="card-link" aria-label="Your money, open it">
      <Card as="section" aria-labelledby="home-worth">
        <p className="sk-card__eyebrow" id="home-worth">
          Your money
        </p>
        {has ? (
          <>
            <Word>{change === null ? "Today" : change >= 0 ? "Up" : "Down"}</Word>
            <p className="sk-card__hero">
              {formatCents(net)} <span className="sk-card__hero-unit">you're worth</span>
            </p>
            {/* Pictures, not sentences (owner, December 10, 2026: "full BUT completely visual"). */}
            <WorthBars
              assets={worth.summary?.assets_cents ?? 0}
              debts={worth.summary?.debts_cents ?? 0}
            />
            {change !== null ? (
              <p className="worth-home__change">
                <span className={change >= 0 ? "worth-home__up" : "worth-home__down"}>
                  {change >= 0 ? "▲" : "▼"} {formatCents(Math.abs(change))}
                </span>
                <span className="worth-home__since">since last month</span>
                <Sparkline
                  points={worth.history.map((h) => h.net_cents)}
                  label={`Net worth over the last ${worth.history.length} months`}
                />
              </p>
            ) : null}
          </>
        ) : (
          <>
            <Word>Start</Word>
            <p className="sk-card__hero sk-card__hero--empty">See it all add up</p>
            <p>Add what you own and owe.</p>
          </>
        )}
      </Card>
    </Link>
  );
}
