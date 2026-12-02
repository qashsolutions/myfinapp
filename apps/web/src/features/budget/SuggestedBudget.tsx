import { Button, Card } from "@stackd/ui";
import { useId, useState } from "react";
import { Link } from "react-router";
import { Word } from "../../app/layout/Word.tsx";
import { useDb } from "../../data/DbProvider.tsx";
import type { Category } from "../../data/db.ts";
import { formatCents, formatMonth } from "../../lib/format.ts";
import { CategoryIcon } from "../categories/CategoryIcon.tsx";
import { useLookups } from "../entries/useEntries.ts";
import type { SuggestedBudget as Suggested } from "./suggest.ts";
import { useSuggestedBudget } from "./suggest.ts";
import { createBudget } from "./useBudget.ts";

/**
 * A budget suggested from the person's own months (owner, December 2, 2026: "suggesting,
 * recommending and not just pulling data"; invariant 130). We suggest; they decide: every trim
 * starts unticked, "Use this budget" saves a zero-based budget they edit like any other, and
 * "Set up my own" opens the usual setup. Shown only for the current month with no budget yet.
 */
export function SuggestedBudget({
  month,
  monthStart,
  onSetUpOwn,
  fallback,
}: {
  month: string;
  monthStart: string;
  onSetUpOwn: () => void;
  fallback: React.ReactNode;
}) {
  const found = useSuggestedBudget(monthStart);
  const lookups = useLookups();
  if (found === undefined || !lookups)
    return (
      <p className="sr-only" role="status">
        Loading
      </p>
    );
  if (found === null) return <>{fallback}</>;
  return (
    <Suggestion
      found={found}
      month={month}
      categories={lookups.categories}
      onSetUpOwn={onSetUpOwn}
    />
  );
}

function Suggestion({
  found,
  month,
  categories,
  onSetUpOwn,
}: {
  found: Suggested;
  month: string;
  categories: Map<string, Category>;
  onSetUpOwn: () => void;
}) {
  const { db } = useDb();
  const id = useId();
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const r = found.result;
  const name = (c: string) => categories.get(c)?.name ?? "A category";
  const cutOf = new Map(
    r.trims.filter((t) => picked.has(t.category_id)).map((t) => [t.category_id, t]),
  );
  const cut = [...cutOf.values()].reduce((a, t) => a + t.cut_cents, 0);
  const saving = r.save_cents + Math.max(0, r.left_cents) + cut;
  const short = Math.max(0, r.save_target_cents - saving);
  const span =
    found.months.length === 1
      ? formatMonth(found.months[0] as string)
      : `your last ${found.months.length} months`;
  const lines = [...r.lines]
    .filter((l) => l.planned_cents > 0)
    .sort((a, b) => b.planned_cents - a.planned_cents);

  async function use() {
    setBusy(true);
    const planned = r.lines.map((l) => ({
      category_id: l.category_id,
      planned_cents: cutOf.get(l.category_id)?.to_cents ?? l.planned_cents,
    }));
    const have = new Set(planned.map((l) => l.category_id));
    const rest = (await db.categories.where("kind").equals("expense").sortBy("sort"))
      .filter((c) => !have.has(c.id))
      .map((c) => ({ category_id: c.id, planned_cents: 0 }));
    await createBudget(db, month, "zero_based", found.takeHomeCents, [...planned, ...rest]);
  }

  return (
    <>
      <Card as="section" aria-label="Suggested budget" className="suggest">
        <p className="sk-card__eyebrow">Suggested for you</p>
        <Word>{short > 0 ? "Short" : "Fits"}</Word>
        <p>
          {short > 0
            ? `Saves ${formatCents(saving)} of your ${formatCents(r.save_target_cents)} goal.`
            : `Saves ${formatCents(saving)} a month. Goal met.`}
        </p>
        <p className="suggest__from">
          From {span}.{" "}
          {found.payFrom === "pay"
            ? `Pay ${formatCents(found.takeHomeCents)} a month.`
            : `About ${formatCents(found.takeHomeCents)} came in a month.`}
        </p>
        <ul className="suggest__lines" aria-label="Your plan a month">
          {lines.map((l) => {
            const t = cutOf.get(l.category_id);
            return (
              <li key={l.category_id}>
                <CategoryIcon id={l.category_id} />
                <span className="suggest__name">{name(l.category_id)}</span>
                <span className="suggest__amount">
                  {t ? (
                    <>
                      <s>{formatCents(l.planned_cents)}</s> {formatCents(t.to_cents)}
                    </>
                  ) : (
                    formatCents(l.planned_cents)
                  )}
                </span>
              </li>
            );
          })}
        </ul>
        {found.unsortedCents > 0 ? (
          <p className="suggest__unsorted">
            {formatCents(found.unsortedCents)} a month isn't sorted yet.{" "}
            <Link to="/review">Sort it</Link> to plan it.
          </p>
        ) : null}
      </Card>
      {r.trims.length > 0 ? (
        <Card as="section" aria-label="Ways to save more" className="suggest">
          <p className="sk-card__eyebrow">Ways to save more</p>
          <p>Tick any you'd like to try.</p>
          <ul className="suggest__trims">
            {r.trims.map((t) => {
              const box = `${id}-${t.category_id}`;
              return (
                <li key={t.category_id}>
                  <input
                    id={box}
                    type="checkbox"
                    checked={picked.has(t.category_id)}
                    onChange={(e) =>
                      setPicked((p) => {
                        const next = new Set(p);
                        if (e.target.checked) next.add(t.category_id);
                        else next.delete(t.category_id);
                        return next;
                      })
                    }
                  />
                  <label htmlFor={box}>
                    <span className="suggest__name">
                      {name(t.category_id)} {formatCents(t.from_cents)} → {formatCents(t.to_cents)}
                    </span>
                    <span className="suggest__save">
                      Saves {formatCents(t.yearly_cents)} a year
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
        </Card>
      ) : null}
      <div className="suggest__actions">
        <Button block disabled={busy} onClick={() => void use()}>
          Use this budget
        </Button>
        <Button block variant="secondary" disabled={busy} onClick={onSetUpOwn}>
          Set up my own
        </Button>
        <p className="suggest__hint">You can change any line after.</p>
      </div>
    </>
  );
}
