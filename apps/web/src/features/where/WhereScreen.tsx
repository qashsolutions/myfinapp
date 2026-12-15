import { useEffect, useId, useState } from "react";
import { useNavigate } from "react-router";
import { ScreenHeader } from "../../app/layout/ScreenHeader.tsx";
import { Word } from "../../app/layout/Word.tsx";
import { useCoverageStart } from "../../data/coverage.ts";
import { formatCents, todayIso } from "../../lib/format.ts";
import { useBoxWidth } from "../../lib/useBoxWidth.ts";
import { useLookups } from "../entries/useEntries.ts";
import { FlowChart } from "../flow/FlowChart.tsx";
import { LevelsChart } from "../flow/LevelsChart.tsx";
import { buildLevels } from "../flow/levels.ts";
import { partOfCategory } from "../four/four.ts";
import { useExpected } from "../insights/expected.ts";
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
import { Donut } from "./Donut.tsx";
import { buildSlices, type Slice, type SliceBy, sliceFlow } from "./slices.ts";
import "./where.css";

type Pick = "dates" | Range;
type ChartKind = "flow" | "donut" | "bars";
const PICK_KEY = "stackd.range.where";
const CHART_KEY = "stackd.where.chart";
const BY_KEY = "stackd.where.by";
const SANKEY_MIN = 560;

const CHARTS: Array<[ChartKind, string]> = [
  ["flow", "Flow"],
  ["donut", "Donut"],
  ["bars", "Bars"],
];
const BYS: Array<[SliceBy, string]> = [
  ["four", "Your four"],
  ["category", "Category"],
  ["merchant", "Merchant"],
];

function readLocal<T extends string>(key: string, allowed: readonly string[], fallback: T): T {
  try {
    const v = localStorage.getItem(key);
    return v && allowed.includes(v) ? (v as T) : fallback;
  } catch {
    return fallback;
  }
}
function writeLocal(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* private mode: kept this visit */
  }
}

/** A small row of choices (Chart, By), the range picker's look. */
function Choice<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: Array<[T, string]>;
  value: T;
  onChange: (v: T) => void;
}) {
  const ids = useId();
  return (
    <fieldset className="range-picker where__choice">
      <legend className="sr-only">{label}</legend>
      {options.map(([v, text]) => (
        <label className="range-picker__option" key={v}>
          <input
            className="range-picker__input"
            type="radio"
            name={`${ids}-c`}
            checked={value === v}
            onChange={() => onChange(v)}
          />
          <span>{text}</span>
        </label>
      ))}
    </fieldset>
  );
}

/**
 * Where it went (owner, December 15, 2026: "a top tap shows a Sankey of the categories the money
 * went to for the period, then month, quarter, half and year"; then, after Monarch's Reports,
 * "an option to select the report format for the same data"). Opened from Home's answer: the same
 * dates by default, or a whole range. Chart: Flow (a Sankey; three columns from 560px when by your
 * four) · Donut · Bars; By: your four · category · merchant, both remembered on this device. One
 * set of slices feeds every chart and the legend; a slice opens its entries for those dates (your
 * four open their categories first). Every number is the period totals' own, only grouped.
 */
export function WhereScreen() {
  const navigate = useNavigate();
  const today = todayIso();
  const period = usePeriod(today);
  const lookups = useLookups();
  const coverage = useCoverageStart();
  const [pick, setPickState] = useState<Pick>(() =>
    readLocal<Pick>(PICK_KEY, ["dates", ...RANGES], "dates"),
  );
  const [chart, setChart] = useState<ChartKind>(() =>
    readLocal<ChartKind>(CHART_KEY, ["flow", "donut", "bars"], "flow"),
  );
  const [by, setBy] = useState<SliceBy>(() =>
    readLocal<SliceBy>(BY_KEY, ["four", "category", "merchant"], "four"),
  );
  const [back, setBack] = useState(0);
  const [bounds, setBounds] = useState<RangeBounds | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [box, W] = useBoxWidth(320);
  const ids = useId();
  const expected = useExpected();
  // A category the person marked "It's expected" says so under its name, with their note.
  const expectedNote = (s: Slice) => {
    const id = s.open?.kind === "category" ? s.open.id : null;
    const row = id ? expected?.[id] : undefined;
    return row ? (
      <span className="where__note">{row.note ? `Expected · ${row.note}` : "Expected"}</span>
    ) : null;
  };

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
    writeLocal(PICK_KEY, p);
  };

  const categories = lookups?.categories;
  const slices: Slice[] =
    totals && categories ? buildSlices(by, totals, categories, month.entries ?? []) : [];
  const outTotal = slices.reduce((s, x) => s + x.cents, 0);
  const pct = (c: number) => (outTotal > 0 ? Math.round((c * 100) / outTotal) : 0);
  const kept = totals ? keptOf(totals) : 0;
  const from = fromAccounts(month.entries, lookups?.accounts);
  const levels =
    by === "four" && totals && categories ? buildLevels(totals, categories, "four") : null;

  const openEntries = (s: Slice) => {
    if (!span || !s.open) return;
    if (s.open.kind === "part") {
      setOpen(open === s.key ? null : s.key);
      return;
    }
    const match =
      s.open.kind === "category"
        ? { words: [], cents: null, category: s.open.id ?? undefined, between: span }
        : { words: [], cents: null, merchant: s.open.key, between: span };
    navigate("/search/entries", { state: { match, title: s.label } });
  };
  // A part of your four opens to its categories, each opening its entries.
  const partCategories = (part: string): Slice[] =>
    (totals?.by_category ?? [])
      .filter(
        (r) =>
          r.out_cents > 0 &&
          partOfCategory(r.category_id ? categories?.get(r.category_id) : undefined) === part,
      )
      .sort((a, b) => b.out_cents - a.out_cents)
      .map((r) => ({
        key: `c:${r.category_id ?? "none"}`,
        label: r.category_id
          ? (categories?.get(r.category_id)?.name ?? "Not sorted")
          : "Not sorted",
        cents: r.out_cents,
        tone: "sub",
        open: { kind: "category", id: r.category_id },
      }));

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
        {/* Measured from the start, so the chart can draw as soon as the totals arrive. */}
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
            <div className="where__controls">
              <Choice
                label="Chart"
                options={CHARTS}
                value={chart}
                onChange={(v) => {
                  setChart(v);
                  writeLocal(CHART_KEY, v);
                }}
              />
              <Choice
                label="By"
                options={BYS}
                value={by}
                onChange={(v) => {
                  setBy(v);
                  setOpen(null);
                  writeLocal(BY_KEY, v);
                }}
              />
            </div>

            {chart === "flow" ? (
              levels && W >= SANKEY_MIN ? (
                <LevelsChart levels={levels} W={W} shares={new Map()} />
              ) : (
                <FlowChart flow={sliceFlow(slices, totals.in_cents)} />
              )
            ) : chart === "donut" ? (
              <div className="where__donut">
                <Donut slices={slices} />
              </div>
            ) : (
              <div className="where__stack" aria-hidden="true">
                {slices.map((s) => (
                  <span
                    key={s.key}
                    className={`where__seg where--${s.tone}`}
                    style={{ flexGrow: s.cents }}
                  />
                ))}
              </div>
            )}

            <ul className="where__parts" aria-label="What it went to">
              {slices.map((s) => {
                const isPart = s.open?.kind === "part";
                const isOpen = isPart && open === s.key;
                return (
                  <li key={s.key} className="where__part">
                    <button
                      type="button"
                      className="where__row"
                      aria-expanded={isPart ? isOpen : undefined}
                      disabled={!s.open}
                      onClick={() => openEntries(s)}
                    >
                      <span className={`where__dot where--${s.tone}`} aria-hidden="true" />
                      <span className="where__name">
                        {s.label}
                        {expectedNote(s)}
                      </span>
                      <span className="where__amount">{formatCents(s.cents)}</span>
                      <span className="where__pct">{pct(s.cents)}%</span>
                      <span className="where__chev" aria-hidden="true">
                        {isPart ? (isOpen ? "▾" : "▸") : s.open ? "›" : ""}
                      </span>
                    </button>
                    {chart === "bars" ? (
                      <span className="where__cat-bar where__row-bar" aria-hidden="true">
                        <span
                          className={`where__cat-fill where--${s.tone}`}
                          style={{ width: `${Math.max(2, (s.cents * 100) / outTotal)}%` }}
                        />
                      </span>
                    ) : null}
                    {isOpen && s.open?.kind === "part" ? (
                      <ul className="where__cats">
                        {partCategories(s.open.part).map((c) => (
                          <li key={c.key}>
                            <button
                              type="button"
                              className="where__cat"
                              onClick={() => openEntries(c)}
                            >
                              <span className="where__cat-name">
                                {c.label}
                                {expectedNote(c)}
                              </span>
                              <span className="where__cat-bar" aria-hidden="true">
                                <span
                                  className={`where__cat-fill where--${s.tone}`}
                                  style={{ width: `${Math.max(2, (c.cents * 100) / s.cents)}%` }}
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
