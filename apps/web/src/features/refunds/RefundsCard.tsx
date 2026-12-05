import "./refunds.css";

import { Button, Card } from "@stackd/ui";
import { Link, useNavigate } from "react-router";
import { Word } from "../../app/layout/Word.tsx";
import { useDb } from "../../data/DbProvider.tsx";
import { formatCents } from "../../lib/format.ts";
import { type RefundView, setRefundWait } from "./refunds.ts";
import { useRefunds } from "./useRefunds.ts";

function word(views: RefundView[]): string {
  if (views.some((v) => v.status === "back")) return "Back";
  return views.some((v) => v.status === "late") ? "Late" : "Waiting";
}

function line(views: RefundView[]): string {
  const back = views.filter((v) => v.status === "back").length;
  const late = views.filter((v) => v.status === "late").length;
  if (back) return `${back} ${back === 1 ? "refund came" : "refunds came"} back`;
  if (late) return `${late} late · worth a call`;
  const total = views.reduce((s, v) => s + v.cents, 0);
  return `${formatCents(total)} on its way`;
}

/**
 * Refunds (December 5, 2026): each charge marked "Waiting for a refund", what came back, and how
 * long it's been. Got it clears one. On New entries always; on Home only when one is back or late.
 */
export function RefundsCard({ today, home = false }: { today: string; home?: boolean }) {
  const { db } = useDb();
  const navigate = useNavigate();
  const views = useRefunds(today);
  if (!views?.length) return null;
  if (home) {
    if (!views.some((v) => v.status !== "waiting")) return null;
    return (
      <Link to="/inbox" className="card-link" aria-label="Open Refunds">
        <Card as="section" aria-labelledby="home-refunds">
          <h2 className="sk-card__title" id="home-refunds">
            Refunds
          </h2>
          <Word>{word(views)}</Word>
          <p className="sk-card__eyebrow">{line(views)}</p>
        </Card>
      </Link>
    );
  }
  return (
    <Card as="section" aria-label="Refunds">
      <h2 className="sk-card__title">Refunds</h2>
      <Word>{word(views)}</Word>
      <p className="refund-line">{line(views)}</p>
      {views.map((v) => (
        <section
          className="refund-row"
          key={v.entry.id}
          aria-label={`Refund from ${v.entry.merchant}`}
        >
          <div className="refund-row__top">
            <span className="refund-row__name">{v.entry.merchant}</span>
            <span>{formatCents(v.cents)}</span>
          </div>
          <p className={`refund-row__state refund-row__state--${v.status}`}>
            {v.status === "back"
              ? `Back · ${formatCents(v.backCents)} came in`
              : v.status === "late"
                ? "Still not back · worth a call"
                : "Watching for it"}
          </p>
          <div className="refund-row__acts">
            <Button size="sm" onClick={() => void setRefundWait(db, v.entry.id, null)}>
              Got it
            </Button>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => navigate(`/entries/${v.entry.id}`)}
            >
              Open
            </Button>
          </div>
        </section>
      ))}
    </Card>
  );
}
