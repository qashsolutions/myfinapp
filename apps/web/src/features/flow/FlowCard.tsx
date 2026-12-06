import "./flow.css";

import { buttonClass, Card } from "@stackd/ui";
import { Link } from "react-router";
import { Word } from "../../app/layout/Word.tsx";
import type { Category } from "../../data/db.ts";
import type { MonthTotals } from "../../engine/bridge.ts";
import { formatCents } from "../../lib/format.ts";
import { ENTRIES_PATH } from "../entries/paths.ts";
import { FlowChart } from "./FlowChart.tsx";
import { useFlow } from "./useFlow.ts";

/** Money in & out's month card (MONEY_CARDS "flow"): where every dollar that came in went. */
export function FlowCard({
  totals,
  categories,
}: {
  totals: MonthTotals | null;
  categories: Map<string, Category> | undefined;
}) {
  const view = useFlow(totals, categories);
  if (!view) return null;
  return (
    <Card as="section" aria-label="Money flow" className="flow-card">
      <p className="flow-card__title">Money flow</p>
      <Word>{view.word}</Word>
      <p className="flow-card__line">{view.line}</p>
      <div className="flow-tiles">
        <p className="flow-tile">
          <span className="flow-tile__value flow-tile__value--in">
            {formatCents(view.tiles.inCents)}
          </span>
          <span className="flow-tile__label">In</span>
        </p>
        <p className="flow-tile">
          <span className="flow-tile__value flow-tile__value--out">
            {formatCents(view.tiles.outCents)}
          </span>
          <span className="flow-tile__label">Out</span>
        </p>
        <p className="flow-tile">
          <span className="flow-tile__value">{formatCents(view.tiles.keptCents)}</span>
          <span className="flow-tile__label">Kept</span>
        </p>
        <p className="flow-tile">
          <span className="flow-tile__value">
            {/* Over says so, never a negative percent (keptRateText's rule). */}
            {view.tiles.keptCents < 0
              ? "Over"
              : view.tiles.rateBps === null
                ? "—"
                : `${Math.round(view.tiles.rateBps / 100)}%`}
          </span>
          <span className="flow-tile__label">Kept of pay</span>
        </p>
      </div>
      <FlowChart flow={view.flow} levels={view.levels} shares={view.shares} />
      <div className="flow-card__acts">
        {view.acts.map((a, i) => (
          <Link
            key={a.to}
            to={a.to}
            className={buttonClass({ variant: i === 0 ? "primary" : "secondary", size: "sm" })}
          >
            {a.text}
          </Link>
        ))}
        <Link to={ENTRIES_PATH} className={buttonClass({ variant: "secondary", size: "sm" })}>
          See the entries
        </Link>
      </div>
    </Card>
  );
}
