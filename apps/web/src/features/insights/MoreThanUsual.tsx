import "./insights.css";

import { Button, Card } from "@stackd/ui";
import { useState } from "react";
import { useDb } from "../../data/DbProvider.tsx";
import { type Category, ignoreClosed } from "../../data/db.ts";
import { formatCents } from "../../lib/format.ts";
import { byLabel } from "../../lib/order.ts";
import { cardText } from "../../moments/catalog.ts";
import { ExpectedSheet } from "./ExpectedSheet.tsx";
import { undoExpected } from "./expected.ts";
import { useMoreThanUsual } from "./useInsights.ts";

/**
 * "More than usual" (fast-follow 8): categories running above the same days of recent months.
 * A fact about the user's own spending, not advice; hidden until there is something to say.
 * Each row can be marked "It's expected" with a note (December 15, 2026); those are listed under
 * Expected with their note and Undo.
 */
export function MoreThanUsual({
  asOf,
  categories,
}: {
  asOf: string;
  categories: Map<string, Category>;
}) {
  const { db } = useDb();
  const result = useMoreThanUsual(asOf);
  const [marking, setMarking] = useState<string | null>(null);
  const name = (id: string) => categories.get(id)?.name ?? "A category";
  const flagged = result?.flagged ?? [];
  // The same reading the hook filtered with, so a row never leaves both lists at once.
  const known = Object.entries(result?.expected ?? {}).sort(([a], [b]) =>
    byLabel(name(a), name(b)),
  );
  if (!result || (flagged.length === 0 && known.length === 0)) return null;
  return (
    <Card as="section" aria-labelledby="more-than-usual-h">
      <h2 className="sk-card__title" id="more-than-usual-h">
        Running higher than usual
      </h2>
      {flagged.length ? (
        <>
          <ul className="insight__list">
            {flagged.slice(0, 3).map((f) => (
              <li key={f.category_id} className="insight__row">
                <span>
                  {name(f.category_id)}
                  {/* Nothing here before: new, not higher (M1, November 29, 2026). */}
                  <span className="insight__sub">
                    {f.usual_cents === 0
                      ? "New this month"
                      : `${formatCents(f.current_cents)} so far, usually about ${formatCents(f.usual_cents)} by now`}
                  </span>
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={`It's expected, ${name(f.category_id)}`}
                    onClick={() => setMarking(f.category_id)}
                  >
                    It's expected
                  </Button>
                </span>
                <strong>+{formatCents(f.increase_cents)}</strong>
              </li>
            ))}
          </ul>
          <p className="insight__kind">
            {cardText("spending_up", {}, flagged[0]?.category_id ?? "")}
          </p>
          <p className="auth__fineprint">
            Compared with the same days before. That's your last{" "}
            {result.months_used === 1 ? "month" : `${result.months_used} months`} with entries.
          </p>
        </>
      ) : (
        <p className="insight__fine">Nothing else is running high.</p>
      )}
      {known.length ? (
        <>
          <h3 className="insight__expected-h">Expected</h3>
          <ul className="insight__list" aria-label="Expected">
            {known.map(([id, row]) => (
              <li key={id} className="insight__row">
                <span>
                  {name(id)}
                  {row.note ? <span className="insight__sub">{row.note}</span> : null}
                </span>
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={`Undo, ${name(id)}`}
                  onClick={() => void undoExpected(db, id).catch(ignoreClosed)}
                >
                  Undo
                </Button>
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {marking ? (
        <ExpectedSheet categoryId={marking} name={name(marking)} onClose={() => setMarking(null)} />
      ) : null}
    </Card>
  );
}
