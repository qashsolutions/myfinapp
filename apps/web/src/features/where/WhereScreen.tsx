import { useEffect, useId, useState } from "react";
import { useNavigate } from "react-router";
import { ScreenHeader } from "../../app/layout/ScreenHeader.tsx";
import { Word } from "../../app/layout/Word.tsx";
import { useCoverageStart } from "../../data/coverage.ts";
import { formatCents, todayIso } from "../../lib/format.ts";
import { useBoxWidth } from "../../lib/useBoxWidth.ts";
import { useLookups } from "../entries/useEntries.ts";
import { LevelsChart } from "../flow/LevelsChart.tsx";
import { buildLevels } from "../flow/levels.ts";
import { partOfCategory } from "../four/four.ts";
import { MoreThanUsual } from "../insights/MoreThanUsual.tsx";
import { keptOf, spentOf } from "../money/kept.ts";
import { useMonthTotals } from "../money/useMonthTotals.ts";
import { periodTitle } from "../period/PeriodFoot.tsx";
import { datesLine, fromAccounts } from "../period/sources.ts";
import { usePeriod } from "../period/usePeriod.ts";
import { RangeStepper } from "../ranges/RangePicker.tsx";
import { RANGE_NAME, RANGES, type Range, type RangeBounds, rangeBounds } from "../ranges/ranges.ts";
import { useYourMoney } from "../yourmoney/useYourMoney.ts";
import { WatchOutCards } from "../yourmoney/WatchOutCards.tsx";
import "./where.css";

type Pick = "dates" | Range;
const PICK_KEY = "stackd.range.where";
const SANKEY_MIN = 560;

/** The four, in the order Home shows them, with their colour and what's left out of them. */
const PARTS = [
  { id: "fixed", label: "Fixed", tone: "a1" },
  { id: "moves", label: "Savings", tone: "save" },
  { id: "investing", label: "Investing", tone: "a2" },
  { id: "guilt", label: "Guilt-free", tone: "a3" },
  { id: "unsorted", label: "Not sorted", tone: "sub" },
] as const;
type PartKey = (typeof PARTS)[number]["id"];

function readPick(): Pick {
  try {
    const v = localStorage.getItem(PICK_KEY);
    return v === "dates" || (RANGES as readonly string[]).includes(v ?? "") ? (v as Pick) : "dates";
  } catch {
    return "dates";
  }
}

/**
 * Where it went (owner, December 15, 2026: "a top tap shows a Sankey of the categories the money
 * went to for the period, then month, quarter, half and year"). Opened from Home's answer: the
 * same dates by default, or a whole range. In → the four → categories, drawn as a Sankey from
 * 560px; below it, one bar per part that opens to its categories, each opening its entries.
 * Every number is the period totals' own, only grouped.
 */
export function WhereScreen() {
  const navigate = useNavigate();
  const today = todayIso();
  const period = usePeriod(today);
  const lookups = useLookups();
  const coverage = useCoverageStart();
  const [pick, setPickState] = useState<Pick>(readPick);
  const [back, setBack] = useState(0);
  const [bounds, setBounds] = useState<RangeBounds | null>(null);
  const [open, setOpen] = useState<PartKey | null>(null);
  const [box, W] = useBoxWidth(320);
  const ids = useId();

  useEffect(() => {
    if (pick === "dates") {
      setBounds(null);
      return;
    }
    let alive = true;
    void rangeBounds(pick, today, coverage ?? null, back).then((b) => {
      if (alive) setBounds(b);
    });
    return () => {
      alive = false;
    };
  }, [pick, today, coverage, back]);

  const span =
    pick === "dates"
      ? period
        ? { start: period.span.start, end: period.span.end }
        : null
      : bounds
        ? { start: bounds.start, end: bounds.end }
        : null;
  const month = useMonthTotals(today, span);
  const money = useYourMoney(today);
  const totals = span ? month.totals : null;

  const setPick = (p: Pick) => {
    setPickState(p);
    setBack(0);
    setOpen(null);
    try {
      localStorage.setItem(PICK_KEY, p);
    } catch {
      /* private mode: kept this visit */
    }
  };

  const categories = lookups?.categories;
  const rows = (totals?.by_category ?? []).filter((r) => r.out_cents > 0);
  const byPart = new Map<PartKey, Array<{ id: string | null; name: string; cents: number }>>();
  for (const r of rows) {
    const category = r.category_id ? categories?.get(r.category_id) : undefined;
    const part = partOfCategory(category);
    const list = byPart.get(part) ?? [];
    list.push({ id: r.category_id, name: category?.name ?? "Not sorted", cents: r.out_cents });
    byPart.set(part, list);
  }
  const partCents = (p: PartKey) => (byPart.get(p) ?? []).reduce((s, c) => s + c.cents, 0);
  const shown = PARTS.filter((p) => partCents(p.id) > 0);
  const outTotal = shown.reduce((s, p) => s + partCents(p.id), 0);
  const levels = totals && categories ? buildLevels(totals, categories, "four") : null;
  const kept = totals ? keptOf(totals) : 0;
  const from = fromAccounts(month.entries, lookups?.accounts);
  const pct = (c: number) => (outTotal > 0 ? Math.round((c * 100) / outTotal) : 0);
  const openEntries = (categoryId: string | null, name: string) => {
    if (!span) return;
    navigate("/search/entries", {
      state: {
        match: { words: [], cents: null, category: categoryId ?? undefined, between: span },
        title: name,
      },
    });
  };

  return (
    <>
      <ScreenHeader title="Where it went" actions={null} back="/" />
      <fieldset className="range-picker where__picker">
        <legend className="sr-only">Time range</legend>
        {(["dates", ...RANGES] as Pick[]).map((p) => (
          <label className="range-picker__option" key={p}>
            <input
              className="range-picker__input"
              type="radio"
              name={`${ids}-pick`}
              checked={pick === p}
              onChange={() => setPick(p)}
            />
            <span aria-hidden="true">{p === "dates" ? "Your dates" : p}</span>
            <span className="sr-only">{p === "dates" ? "Your dates" : RANGE_NAME[p]}</span>
          </label>
        ))}
      </fieldset>
      {pick !== "dates" ? <RangeStepper bounds={bounds} onBack={setBack} /> : null}

      <section className="where sk-card" aria-labelledby="where-word">
        {/* Measured from the start, so the Sankey can show as soon as the totals arrive. */}
        <div ref={box} className="where__measure" aria-hidden="true" />
        <p className="sk-card__eyebrow">
          {pick === "dates" ? periodTitle(period?.span.kind) : bounds?.label}
        </p>
        {!totals ? (
          <p role="status">Adding it up…</p>
        ) : outTotal === 0 ? (
          <>
            <Word>Start</Word>
            <p id="where-word">Nothing spent in these dates yet.</p>
          </>
        ) : (
          <>
            <Word className="where__word">{kept < 0 ? "Over" : "Kept"}</Word>
            <p className="where__line" id="where-word">
              {formatCents(spentOf(totals))} out of {formatCents(totals.in_cents)} in.
            </p>
            {/* One bar of the four: each part's share of what went out. */}
            <div className="where__stack" aria-hidden="true">
              {shown.map((p) => (
                <span
                  key={p.id}
                  className={`where__seg where--${p.tone}`}
                  style={{ flexGrow: partCents(p.id) }}
                />
              ))}
            </div>
            {levels && W >= SANKEY_MIN ? (
              <LevelsChart levels={levels} W={W} shares={new Map()} />
            ) : null}
            <ul className="where__parts">
              {shown.map((p) => {
                const cents = partCents(p.id);
                const list = [...(byPart.get(p.id) ?? [])].sort((a, b) => b.cents - a.cents);
                const isOpen = open === p.id;
                return (
                  <li key={p.id} className="where__part">
                    <button
                      type="button"
                      className="where__row"
                      aria-expanded={isOpen}
                      onClick={() => setOpen(isOpen ? null : p.id)}
                    >
                      <span className={`where__dot where--${p.tone}`} aria-hidden="true" />
                      <span className="where__name">{p.label}</span>
                      <span className="where__amount">{formatCents(cents)}</span>
                      <span className="where__pct">{pct(cents)}%</span>
                      <span className="where__chev" aria-hidden="true">
                        {isOpen ? "▾" : "▸"}
                      </span>
                    </button>
                    {isOpen ? (
                      <ul className="where__cats">
                        {list.map((c) => (
                          <li key={c.id ?? "none"}>
                            <button
                              type="button"
                              className="where__cat"
                              onClick={() => openEntries(c.id, c.name)}
                            >
                              <span className="where__cat-name">{c.name}</span>
                              <span className="where__cat-bar" aria-hidden="true">
                                <span
                                  className={`where__cat-fill where--${p.tone}`}
                                  style={{ width: `${Math.max(2, (c.cents * 100) / cents)}%` }}
                                />
                              </span>
                              <span className="where__amount">{formatCents(c.cents)}</span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </>
        )}
        {span ? (
          <p className="card-source">
            {datesLine(span.start, span.end, today)}
            {from ? ` ${from}` : ""}
          </p>
        ) : null}
      </section>
      {/* Worth a look (owner, December 15, 2026: "act like a guide"): what's rising, then the
          flags the app already raises, each with one thing to do. */}
      <div className="where__guide">
        {categories ? <MoreThanUsual asOf={today} categories={categories} /> : null}
        <WatchOutCards today={today} money={money} />
      </div>
    </>
  );
}
