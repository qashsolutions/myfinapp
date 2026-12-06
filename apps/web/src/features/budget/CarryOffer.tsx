import { Button, Card } from "@stackd/ui";
import { Word } from "../../app/layout/Word.tsx";
import { useDb } from "../../data/DbProvider.tsx";
import type { Category } from "../../data/db.ts";
import { addMonths } from "../../engine/bridge.ts";
import { formatCents } from "../../lib/format.ts";
import { ROLLOVER_OFFER_HIDDEN, type RolloverView, setRollover } from "./rollover.ts";

/**
 * The carry-over offer (December 5, 2026: "tell the person something of value and let them act
 * on it"): lines with money left last month that don't roll over yet. Carry it turns rollover on
 * from last month, so that leftover joins this month's plan at once; Not now hides the offer
 * until next month.
 */
export function RolloverOffer({
  view,
  month,
  categories,
}: {
  view: RolloverView;
  month: string;
  categories: Map<string, Category>;
}) {
  const { db } = useDb();
  if (view.offerHidden || view.offers.length === 0) return null;
  const total = view.offers.reduce((s, o) => s + o.leftCents, 0);
  return (
    <Card as="section" aria-label="Carry over what's left">
      <Word>Left</Word>
      <p className="sk-card__eyebrow">{formatCents(total)} unspent last month. Carry it over?</p>
      {view.offers.map((o) => (
        <div className="roll-offer__row" key={o.categoryId}>
          <span>
            {categories.get(o.categoryId)?.name ?? "Category"} · {formatCents(o.leftCents)} left
          </span>
          <Button
            size="sm"
            variant="secondary"
            onClick={async () =>
              setRollover(db, o.categoryId, (await addMonths(`${month}-01`, -1)).slice(0, 7))
            }
          >
            Carry it
          </Button>
        </div>
      ))}
      <div className="roll-offer__acts">
        <Button
          size="sm"
          variant="secondary"
          onClick={() =>
            db.settings.put({
              key: ROLLOVER_OFFER_HIDDEN,
              value: month,
              updated_at: new Date().toISOString(),
            })
          }
        >
          Not now
        </Button>
      </div>
    </Card>
  );
}
