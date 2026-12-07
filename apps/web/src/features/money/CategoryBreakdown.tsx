import { Card } from "@stackd/ui";
import { Link } from "react-router";
import type { Category } from "../../data/db.ts";
import type { MonthTotals } from "../../engine/bridge.ts";
import { formatCents } from "../../lib/format.ts";
import { CategoryIcon } from "../categories/CategoryIcon.tsx";

const SHOWN = 6;
/** One colour per row, the same in the stacked bar, from the palette's tokens only. */
const TONES = ["a1", "a2", "a3", "success", "warning", "danger"] as const;

/**
 * Where it went (December 1, 2026: "more visual"): the total spent, one bar split by category
 * in the rows' colours, then each category with its icon, amount, a bar and its share; the rest
 * folded into one row. Over a range, each category's average a month too.
 */
export function CategoryBreakdown({
  totals,
  categories,
  averages,
  empty = "Nothing out this month yet.",
  linked = false,
}: {
  /** Each category's name opens its entries and its months with the usual (December 7, 2026). */
  linked?: boolean;
  totals: Pick<MonthTotals, "by_category">;
  categories: Map<string, Category>;
  /** Over a time range: each category's average a month, shown under its total. */
  averages?: Map<string | null, number>;
  empty?: string;
}) {
  const rows = totals.by_category.filter((r) => r.out_cents > 0);
  if (rows.length === 0) {
    return (
      <Card>
        <p>{empty}</p>
      </Card>
    );
  }
  const total = rows.reduce((sum, r) => sum + r.out_cents, 0);
  const shown = rows.slice(0, SHOWN);
  const rest = rows.slice(SHOWN);
  const restTotal = rest.reduce((sum, r) => sum + r.out_cents, 0);
  const name = (id: string | null) =>
    id ? (categories.get(id)?.name ?? "Unknown") : "Uncategorized";
  const pct = (cents: number) => Math.round((cents / total) * 100);
  const segments = [
    ...shown.map((r, i) => ({ key: r.category_id ?? "none", cents: r.out_cents, tone: TONES[i] })),
    ...(restTotal > 0 ? [{ key: "rest", cents: restTotal, tone: "sub" as const }] : []),
  ];
  return (
    <Card as="section" aria-label="By category">
      <p className="spend-total__label">Spent</p>
      <p className="spend-total">{formatCents(total)}</p>
      <div
        className="spend-bar"
        role="img"
        aria-label={`Spent ${formatCents(total)}: ${shown
          .map((r) => `${name(r.category_id)} ${pct(r.out_cents)}%`)
          .join(", ")}${restTotal > 0 ? `, the rest ${pct(restTotal)}%` : ""}`}
      >
        {segments.map((s) => (
          <span
            key={s.key}
            className={`spend-bar__seg tone--${s.tone}`}
            style={{ flexGrow: s.cents }}
          />
        ))}
      </div>
      {shown.map((r, i) => (
        <div className={`cat-row tone--${TONES[i]}`} key={r.category_id ?? "none"}>
          <div className="cat-row__top">
            <span className="cat-row__icon">
              <CategoryIcon id={r.category_id} />
            </span>
            {linked && r.category_id ? (
              <Link
                className="cat-row__name cat-row__link"
                to="/search/entries"
                state={{
                  match: { words: [], cents: null, category: r.category_id },
                  title: name(r.category_id),
                }}
              >
                {name(r.category_id)}
              </Link>
            ) : (
              <span className="cat-row__name">{name(r.category_id)}</span>
            )}
            <span className="cat-row__amount">
              {formatCents(r.out_cents)}
              {averages?.has(r.category_id) ? (
                <span className="cat-row__avg">
                  {" "}
                  · {formatCents(averages.get(r.category_id) ?? 0)}/mo
                </span>
              ) : null}
            </span>
          </div>
          <div className="cat-row__line">
            <div className="cat-row__bar" aria-hidden="true">
              <div className="cat-row__fill" style={{ width: `${pct(r.out_cents)}%` }} />
            </div>
            <span className="cat-row__pct">{pct(r.out_cents)}%</span>
          </div>
        </div>
      ))}
      {rest.length > 0 ? (
        <div className="cat-row cat-row--more tone--sub">
          <div className="cat-row__top">
            <span className="cat-row__icon">
              <CategoryIcon id="cat-other" />
            </span>
            <span className="cat-row__name">
              {rest.length} more {rest.length === 1 ? "category" : "categories"}
            </span>
            <span className="cat-row__amount">{formatCents(restTotal)}</span>
          </div>
          <div className="cat-row__line">
            <div className="cat-row__bar" aria-hidden="true">
              <div className="cat-row__fill" style={{ width: `${pct(restTotal)}%` }} />
            </div>
            <span className="cat-row__pct">{pct(restTotal)}%</span>
          </div>
        </div>
      ) : null}
    </Card>
  );
}
