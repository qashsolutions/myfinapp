import { Button, Card, ProgressBar } from "@stackd/ui";
import { useState } from "react";
import { Word } from "../../app/layout/Word.tsx";
import type { Category } from "../../data/db.ts";
import { formatCents, formatMonth, formatMonthAbbr, todayIso } from "../../lib/format.ts";
import { BUCKET_LABELS } from "./RuleView.tsx";
import { type BudgetYearView, useBudgetYear, type YearLine } from "./useBudgetYear.ts";

/**
 * Budget's Year view (owner, December 7, 2026, after Monarch's year-to-date progress): the year
 * so far against the plan, each month's spent against its plan (tap one to see both and open
 * it), then each part of the plan for the year so far.
 */
export function BudgetYear({
  categories,
  onOpenMonth,
}: {
  categories: Map<string, Category>;
  onOpenMonth: (start: string) => void;
}) {
  const today = todayIso();
  const thisYear = Number(today.slice(0, 4));
  const [year, setYear] = useState(thisYear);
  const view = useBudgetYear(year, today);
  return (
    <>
      <div className="entries-month">
        <button
          type="button"
          className="entries-month__btn"
          aria-label="Previous year"
          disabled={!!view && year <= view.first_year}
          onClick={() => setYear(year - 1)}
        >
          ‹
        </button>
        <span className="entries-month__mid">
          <span className="entries-month__label" aria-live="polite">
            {year}
          </span>
          {year !== thisYear ? (
            <button
              type="button"
              className="entries-month__today"
              onClick={() => setYear(thisYear)}
            >
              Today
            </button>
          ) : null}
        </span>
        <button
          type="button"
          className="entries-month__btn"
          aria-label="Next year"
          disabled={year >= thisYear}
          onClick={() => setYear(year + 1)}
        >
          ›
        </button>
      </div>
      {view ? <YearBody view={view} categories={categories} onOpenMonth={onOpenMonth} /> : null}
    </>
  );
}

function YearBody({
  view,
  categories,
  onOpenMonth,
}: {
  view: BudgetYearView;
  categories: Map<string, Category>;
  onOpenMonth: (start: string) => void;
}) {
  const [picked, setPicked] = useState<string | null>(null);
  if (view.budgeted === 0)
    return (
      <Card>
        <Word>Start</Word>
        <p>No budget in {view.year} yet.</p>
      </Card>
    );
  const over = view.spent_cents > view.planned_cents;
  const top = Math.max(1, ...view.months.map((m) => Math.max(m.planned_cents, m.spent_cents)));
  const pct = (cents: number) => `${Math.round((cents / top) * 1000) / 10}%`;
  const chosen = view.months.find((m) => m.start === picked && m.summary) ?? null;
  return (
    <>
      <Card as="div" role="group" aria-label={`${view.year} so far`}>
        <Word>{over ? "Over" : "On track"}</Word>
        <p className="sk-card__hero">
          {formatCents(view.spent_cents)}{" "}
          <span className="sk-card__hero-unit">of {formatCents(view.planned_cents)}</span>
        </p>
        <p>
          Needs and wants, {view.budgeted} {view.budgeted === 1 ? "month" : "months"} with a plan.
        </p>
        {view.save_planned_cents > 0 || view.saved_cents > 0 ? (
          <p className="budget-year__line">
            Saved {formatCents(view.saved_cents)} of {formatCents(view.save_planned_cents)}.
          </p>
        ) : null}
        <div className="budget-year__months">
          {view.months.map((m) => {
            const label = m.summary
              ? `${formatMonth(m.start)}: ${formatCents(m.spent_cents)} spent of ${formatCents(m.planned_cents)} planned`
              : `${formatMonth(m.start)}: no budget`;
            return (
              <button
                key={m.start}
                type="button"
                className={`budget-year__month${picked === m.start ? " budget-year__month--on" : ""}`}
                aria-label={label}
                aria-pressed={picked === m.start}
                disabled={!m.summary}
                onClick={() => setPicked(picked === m.start ? null : m.start)}
              >
                <span className="budget-year__col">
                  {m.summary ? (
                    <>
                      <span
                        className={`budget-year__bar${m.spent_cents > m.planned_cents ? " budget-year__bar--over" : ""}`}
                        style={{ height: pct(m.spent_cents) }}
                      />
                      <span
                        className="budget-year__plan"
                        style={{ bottom: pct(m.planned_cents) }}
                      />
                    </>
                  ) : null}
                </span>
                <span className="budget-year__abbr" aria-hidden="true">
                  {formatMonthAbbr(m.start).slice(0, 1)}
                </span>
              </button>
            );
          })}
        </div>
        <p className="budget-year__key">
          <span className="budget-year__key-plan" aria-hidden="true" /> Plan · bar is spent
        </p>
        {chosen ? (
          <div className="budget-year__picked" role="status">
            <p>
              {formatMonth(chosen.start)}: {formatCents(chosen.spent_cents)} spent of{" "}
              {formatCents(chosen.planned_cents)} planned.
            </p>
            <Button size="sm" variant="secondary" onClick={() => onOpenMonth(chosen.start)}>
              Open {formatMonth(chosen.start).split(" ")[0]}
            </Button>
          </div>
        ) : null}
      </Card>
      <Card as="section" aria-label="Your plan this year">
        <p className="sk-card__eyebrow">Your plan this year</p>
        {view.buckets.map((l) => (
          <YearRow key={l.key} line={l} name={BUCKET_LABELS[l.bucket ?? "need"][0]} />
        ))}
      </Card>
      {view.categories?.length ? (
        <Card as="section" aria-label="By category this year">
          <p className="sk-card__eyebrow">By category this year</p>
          {view.categories.map((l) => (
            <YearRow
              key={l.key}
              line={l}
              name={l.category_id ? (categories.get(l.category_id)?.name ?? "Unknown") : "Unknown"}
            />
          ))}
        </Card>
      ) : null}
    </>
  );
}

function YearRow({ line, name }: { line: YearLine; name: string }) {
  const save = line.bucket === "save";
  const over = !save && line.spent_cents > line.planned_cents;
  const fraction =
    line.planned_cents > 0 ? line.spent_cents / line.planned_cents : line.spent_cents > 0 ? 1 : 0;
  const text = `${formatCents(line.spent_cents)} of ${formatCents(line.planned_cents)}`;
  return (
    <div className="budget-year__row">
      <div className="budget-year__row-top">
        <span>{name}</span>
        <span className="budget-year__row-amount">{text}</span>
      </div>
      <ProgressBar
        fraction={fraction}
        label={`${name} this year`}
        valueText={text}
        tone={over ? "danger" : save && fraction >= 1 ? "success" : "accent"}
      />
    </div>
  );
}
