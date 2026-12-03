import "../auth/auth.css";
import "../../app/layout/customize.css";
import "./whatif.css";

import { Card } from "@stackd/ui";
import { useLiveQuery } from "dexie-react-hooks";
import { type PointerEvent, useEffect, useId, useRef, useState } from "react";
import { Link } from "react-router";
import { ScreenHeader } from "../../app/layout/ScreenHeader.tsx";
import { Word } from "../../app/layout/Word.tsx";
import { useDb } from "../../data/DbProvider.tsx";
import { ignoreClosed } from "../../data/db.ts";
import { parseAmount, type WhatIfPlan, whatIfPlan } from "../../engine/bridge.ts";
import { formatCents, formatMonth, todayIso } from "../../lib/format.ts";
import { parseWholeNumber } from "../../lib/ownValues.ts";
import { useBoxWidth } from "../../lib/useBoxWidth.ts";
import {
  BLOCKS,
  type Block,
  type BlockKind,
  blockInfo,
  MAX_BLOCKS,
  moveBlock,
  PLAN_SETTING,
  type PlanSetting,
  readPlan,
  toChanges,
  YEARS_MAX,
  YEARS_MIN,
} from "./planState.ts";
import { type PlanInputs, usePlanInputs } from "./usePlanInputs.ts";
import { monthsWords } from "./WhatIfScreen.tsx";

const DISCLAIMER = "An illustration from your own numbers, not advice.";

function newId(): string {
  return `b-${crypto.randomUUID()}`;
}

/**
 * Build your own (owner, December 2, 2026): the website's tool with the person's own debts,
 * savings and saving pace filled in. Changes are tapped or dragged into the plan and run
 * together through whatif.plan. Nothing is moved; the plan is kept in `settings` `whatif.plan`.
 */
export function BuildYourOwn() {
  const { db } = useDb();
  const today = todayIso();
  const inputs = usePlanInputs(today);
  const stored = useLiveQuery(
    async () => readPlan((await db.settings.get(PLAN_SETTING))?.value),
    [db],
  );
  const [plan, setPlan] = useState<PlanSetting | null>(null);
  useEffect(() => {
    if (plan === null && stored) setPlan(stored);
  }, [plan, stored]);

  const update = (next: PlanSetting) => {
    setPlan(next);
    // Written at once, as What if's last try is: a delay would lose it on a reload.
    void db.settings
      .put({ key: PLAN_SETTING, value: next, updated_at: new Date().toISOString() })
      .catch(ignoreClosed);
  };

  const [result, setResult] = useState<WhatIfPlan | null>(null);
  const [problem, setProblem] = useState<{ blockId: string | null; text: string } | null>(null);
  useEffect(() => {
    if (!plan || !inputs) return;
    let alive = true;
    void whatIfPlan({
      debts: inputs.debts,
      extraCents: inputs.extra,
      savingsCents: plan.savings_cents ?? inputs.savings,
      saveCents: plan.save_cents ?? inputs.save,
      returnBps: inputs.rateBps,
      months: plan.years * 12,
      changes: toChanges(plan.blocks),
      asOf: today,
      order: inputs.order,
      freedTo: plan.freed_to,
    })
      .then((r) => {
        if (!alive) return;
        setResult(r);
        setProblem(null);
      })
      .catch((err: unknown) => {
        if (!alive) return;
        const code = (err as { code?: string }).code;
        if (code === "not_enough_savings") {
          const lump = plan.blocks.find((b) => b.kind === "lump");
          setProblem({ blockId: lump?.id ?? null, text: "That's more than your savings." });
        } else if (code === "too_large") {
          setProblem({ blockId: null, text: "Those numbers are too large." });
        } else {
          ignoreClosed(err);
        }
      });
    return () => {
      alive = false;
    };
  }, [plan, inputs, today]);

  if (!plan || !inputs) {
    return (
      <>
        <ScreenHeader title="Build your own" actions={null} back="/what-if" />
        <p className="auth__hint">Working it out…</p>
      </>
    );
  }

  const add = (kind: BlockKind, at = plan.blocks.length) => {
    if (plan.blocks.length >= MAX_BLOCKS) {
      setProblem({ blockId: null, text: `Up to ${MAX_BLOCKS} changes.` });
      return;
    }
    const blocks = plan.blocks.slice();
    blocks.splice(at, 0, { id: newId(), kind, cents: blockInfo(kind).cents });
    update({ ...plan, blocks });
  };

  return (
    <>
      <ScreenHeader title="Build your own" actions={null} back="/what-if" />
      {result ? <PlanResultCard r={result} years={plan.years} /> : null}
      {problem ? (
        <p className="auth__error" role="alert">
          {problem.text}
        </p>
      ) : null}
      <PlanList plan={plan} onChange={update} badBlock={problem?.blockId ?? null} />
      <Palette onAdd={add} />
      <YourNumbers inputs={inputs} plan={plan} onChange={update} />
      <p className="sk-card__eyebrow">{DISCLAIMER} Nothing is moved.</p>
    </>
  );
}

function PlanResultCard({ r, years }: { r: WhatIfPlan; years: number }) {
  const more = r.savings_more_cents;
  const inYears = `in ${years} ${years === 1 ? "year" : "years"}`;
  const savingsLine =
    more > 0
      ? `${formatCents(more)} more saved ${inYears}.`
      : more < 0
        ? `${formatCents(-more)} less saved ${inYears}.`
        : null;
  let word: string;
  let line: string;
  let detail: string | null = null;
  if (r.status === "no_debt") {
    word = more > 0 ? "Saved" : "Same";
    line = `${formatCents(r.after.savings_cents)} saved ${inYears}`;
    detail = savingsLine;
  } else if (r.status === "stalled") {
    word = "Stalled";
    line = "A payment doesn't cover its interest.";
    detail = "Add more on debts to see a date.";
  } else if (r.status === "same") {
    word = "Same";
    line = r.after.debt_free_month
      ? `Debt-free by ${formatMonth(`${r.after.debt_free_month}-01`)}`
      : "Same debt-free date";
    detail = savingsLine;
  } else {
    word = "Sooner";
    line =
      r.months_sooner !== null && r.interest_saved_cents !== null
        ? `Debt-free ${monthsWords(r.months_sooner)} sooner · ${formatCents(r.interest_saved_cents)} less interest`
        : `Debt-free by ${formatMonth(`${r.after.debt_free_month}-01`)}`;
    detail = savingsLine;
  }
  return (
    <Card as="section" aria-label="With your changes">
      <Word>{word}</Word>
      <p role="status">{line}</p>
      {detail ? <p className="sk-card__eyebrow">{detail}</p> : null}
      <PlanChart r={r} years={years} words={`${word}. ${line}`} />
    </Card>
  );
}

const DESIGN_W = 354;
const CHART_H = 140;

/** Debt and savings over the years shown: with the changes solid, as things are dashed. */
function PlanChart({ r, years, words }: { r: WhatIfPlan; years: number; words: string }) {
  const [box, W] = useBoxWidth(DESIGN_W);
  const all = [...r.before.points, ...r.after.points];
  const top = Math.max(1, ...all.map((p) => Math.max(p.debt_cents ?? 0, p.savings_cents)));
  const last = Math.max(1, r.after.points.length - 1);
  const x = (m: number) => 2 + ((W - 4) * m) / last;
  const y = (v: number) => CHART_H - 2 - ((CHART_H - 4) * v) / top;
  const path = (
    pts: WhatIfPlan["after"]["points"],
    pick: (p: WhatIfPlan["after"]["points"][number]) => number | null,
  ) =>
    pts
      .filter((p) => pick(p) !== null)
      .map((p, i) => `${i ? "L" : "M"}${x(p.month).toFixed(1)},${y(pick(p) as number).toFixed(1)}`)
      .join("");
  return (
    <div ref={box} className="plan-chart">
      <svg width={W} height={CHART_H} viewBox={`0 0 ${W} ${CHART_H}`} role="img" aria-label={words}>
        <path
          className="plan-chart__line plan-chart__line--debt plan-chart__line--now"
          d={path(r.before.points, (p) => p.debt_cents)}
        />
        <path
          className="plan-chart__line plan-chart__line--save plan-chart__line--now"
          d={path(r.before.points, (p) => p.savings_cents)}
        />
        <path
          className="plan-chart__line plan-chart__line--debt"
          d={path(r.after.points, (p) => p.debt_cents)}
        />
        <path
          className="plan-chart__line plan-chart__line--save"
          d={path(r.after.points, (p) => p.savings_cents)}
        />
      </svg>
      <p className="plan-chart__axis" aria-hidden="true">
        <span>Today</span>
        <span>
          In {years} {years === 1 ? "year" : "years"}
        </span>
      </p>
      <p className="plan-chart__legend" aria-hidden="true">
        <span>
          <i className="plan-chart__key plan-chart__key--debt" /> Debt
        </span>
        <span>
          <i className="plan-chart__key plan-chart__key--save" /> Savings
        </span>
        <span>
          <i className="plan-chart__key plan-chart__key--now" /> As things are
        </span>
      </p>
    </div>
  );
}

/** A box for an amount, read by the engine; a bad one is said and the last good one kept. */
function AmountBox({
  id,
  label,
  cents,
  onCents,
  invalid,
}: {
  id: string;
  label: string;
  cents: number;
  onCents: (cents: number) => void;
  invalid?: boolean;
}) {
  const [text, setText] = useState((cents / 100).toFixed(2));
  const [bad, setBad] = useState(false);
  return (
    <span className="plan-amount">
      <label className="sr-only" htmlFor={id}>
        {label}
      </label>
      <span aria-hidden="true">$</span>
      <input
        id={id}
        className="auth__input plan-amount__input"
        inputMode="decimal"
        autoComplete="off"
        value={text}
        aria-invalid={bad || invalid ? true : undefined}
        onChange={(e) => {
          const next = e.target.value;
          setText(next);
          void parseAmount(next)
            .then((c) => {
              if (c < 0) throw new Error("negative");
              setBad(false);
              onCents(c);
            })
            .catch(() => setBad(true));
        }}
      />
      {bad ? (
        <span className="auth__error" role="alert">
          Enter an amount like 100.
        </span>
      ) : null}
    </span>
  );
}

/** The changes in the plan: drag by the handle, or Move up / Move down; each its own amount. */
function PlanList({
  plan,
  onChange,
  badBlock,
}: {
  plan: PlanSetting;
  onChange: (p: PlanSetting) => void;
  badBlock: string | null;
}) {
  const list = useRef<HTMLOListElement>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const [said, setSaid] = useState("");
  const latest = useRef(plan);
  latest.current = plan;

  const setBlocks = (blocks: Block[]) => onChange({ ...latest.current, blocks });
  const startDrag = (e: PointerEvent<HTMLButtonElement>, id: string) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    setDragging(id);
  };
  const dragOver = (e: PointerEvent<HTMLButtonElement>, id: string) => {
    if (dragging !== id || !list.current) return;
    const rows = [...list.current.querySelectorAll<HTMLElement>("[data-block]")];
    const over = rows.findIndex((r) => {
      const box = r.getBoundingClientRect();
      return e.clientY >= box.top && e.clientY <= box.bottom;
    });
    const from = latest.current.blocks.findIndex((b) => b.id === id);
    if (over >= 0 && over !== from) setBlocks(moveBlock(latest.current.blocks, from, over));
  };
  const endDrag = (id: string) => {
    if (dragging !== id) return;
    const at = latest.current.blocks.findIndex((b) => b.id === id);
    setSaid(
      `${blockInfo(latest.current.blocks[at]?.kind ?? "spend_less").label} is now ${at + 1} of ${latest.current.blocks.length}`,
    );
    setDragging(null);
  };

  return (
    // The whole card is where a change is dropped (Palette finds it under the pointer).
    <Card as="section" aria-label="Your plan" data-plan-drop="true">
      <h2 className="sk-card__title">Your plan</h2>
      <ol ref={list} className="plan-list" aria-label="Changes in your plan">
        {plan.blocks.map((b, i) => {
          const info = blockInfo(b.kind);
          return (
            <li
              key={b.id}
              data-block={b.id}
              className={`plan-list__row${dragging === b.id ? " plan-list__row--dragging" : ""}`}
            >
              <button
                type="button"
                className="customize__handle"
                aria-label={`Drag ${info.label}`}
                onPointerDown={(e) => startDrag(e, b.id)}
                onPointerMove={(e) => dragOver(e, b.id)}
                onPointerUp={() => endDrag(b.id)}
                onPointerCancel={() => endDrag(b.id)}
              >
                <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
                  <path
                    d="M8 6h.01M16 6h.01M8 12h.01M16 12h.01M8 18h.01M16 18h.01"
                    stroke="currentColor"
                    strokeWidth="3.2"
                    strokeLinecap="round"
                  />
                </svg>
              </button>
              <span className="plan-list__what">
                <strong>{info.label}</strong>
                <span className="sk-card__eyebrow">{info.hint}</span>
              </span>
              <AmountBox
                id={`plan-${b.id}`}
                label={`${info.label}, amount`}
                cents={b.cents}
                invalid={badBlock === b.id}
                onCents={(cents) =>
                  setBlocks(latest.current.blocks.map((x) => (x.id === b.id ? { ...x, cents } : x)))
                }
              />
              <span className="customize__moves">
                <button
                  type="button"
                  className="customize__move"
                  aria-label={`Move ${info.label} up`}
                  onClick={() => {
                    if (i === 0) return setSaid(`${info.label} is already first`);
                    setBlocks(moveBlock(plan.blocks, i, i - 1));
                    setSaid(`${info.label} moved to ${i} of ${plan.blocks.length}`);
                  }}
                >
                  ↑
                </button>
                <button
                  type="button"
                  className="customize__move"
                  aria-label={`Move ${info.label} down`}
                  onClick={() => {
                    if (i === plan.blocks.length - 1)
                      return setSaid(`${info.label} is already last`);
                    setBlocks(moveBlock(plan.blocks, i, i + 1));
                    setSaid(`${info.label} moved to ${i + 2} of ${plan.blocks.length}`);
                  }}
                >
                  ↓
                </button>
                <button
                  type="button"
                  className="customize__move"
                  aria-label={`Remove ${info.label}`}
                  onClick={() => {
                    setBlocks(plan.blocks.filter((x) => x.id !== b.id));
                    setSaid(`${info.label} removed`);
                  }}
                >
                  ✕
                </button>
              </span>
            </li>
          );
        })}
      </ol>
      {plan.blocks.length === 0 ? (
        <p className="plan-list__empty">Drag a change here, or tap one below.</p>
      ) : null}
      <p className="sr-only" aria-live="polite">
        {said}
      </p>
    </Card>
  );
}

/** The changes to add: tap one, or drag it up into the plan. */
function Palette({ onAdd }: { onAdd: (kind: BlockKind) => void }) {
  const [dragging, setDragging] = useState<BlockKind | null>(null);
  const moved = useRef(false);
  const drop = (e: PointerEvent<HTMLButtonElement>, kind: BlockKind) => {
    const target = document.elementFromPoint(e.clientX, e.clientY);
    if (target?.closest("[data-plan-drop]")) onAdd(kind);
  };
  return (
    <Card as="section" aria-label="Changes to add">
      <h2 className="sk-card__title">Changes</h2>
      <p className="sk-card__eyebrow">Tap one, or drag it into your plan.</p>
      <ul className="plan-palette">
        {BLOCKS.map((b) => (
          <li key={b.kind}>
            <button
              type="button"
              className={`plan-palette__block${dragging === b.kind ? " plan-palette__block--dragging" : ""}`}
              onPointerDown={(e) => {
                moved.current = false;
                e.currentTarget.setPointerCapture?.(e.pointerId);
                setDragging(b.kind);
              }}
              onPointerMove={() => {
                if (dragging === b.kind) moved.current = true;
              }}
              onPointerUp={(e) => {
                if (dragging === b.kind && moved.current) drop(e, b.kind);
                setDragging(null);
              }}
              onPointerCancel={() => setDragging(null)}
              onClick={() => {
                // A tap (or Enter / Space) adds it; a drag already did.
                if (!moved.current) onAdd(b.kind);
                moved.current = false;
              }}
            >
              <span className="plan-palette__plus" aria-hidden="true">
                +
              </span>
              <span>
                <strong>{b.label}</strong> <span className="sk-card__eyebrow">{b.hint}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/** What the plan starts from, read from the person's data; savings and pace take their own. */
function YourNumbers({
  inputs,
  plan,
  onChange,
}: {
  inputs: PlanInputs;
  plan: PlanSetting;
  onChange: (p: PlanSetting) => void;
}) {
  const ids = useId();
  const [yearsText, setYearsText] = useState(String(plan.years));
  const [yearsBad, setYearsBad] = useState(false);
  const owed = inputs.debts.reduce((n, d) => n + d.balance_cents, 0);
  return (
    <Card as="section" aria-label="Your numbers">
      <h2 className="sk-card__title">Your numbers</h2>
      <p>
        {inputs.debts.length === 0
          ? "No debts in your plan."
          : `${inputs.debts.length} ${inputs.debts.length === 1 ? "debt" : "debts"} · ${formatCents(owed)} owed.`}{" "}
        <Link to="/bills?tab=debt">Debt payoff</Link>
      </p>
      <div className="plan-numbers">
        <span className="auth__label">Savings today</span>
        <AmountBox
          key={plan.savings_cents === null ? "read" : "own"}
          id={`${ids}-savings`}
          label="Savings today"
          cents={plan.savings_cents ?? inputs.savings}
          onCents={(c) => onChange({ ...plan, savings_cents: c })}
        />
        <span className="auth__label">Saving a month</span>
        <AmountBox
          key={plan.save_cents === null ? "read" : "own"}
          id={`${ids}-save`}
          label="Saving a month"
          cents={plan.save_cents ?? inputs.save}
          onCents={(c) => onChange({ ...plan, save_cents: c })}
        />
        <label className="auth__label" htmlFor={`${ids}-years`}>
          Years to show
        </label>
        <span>
          <input
            id={`${ids}-years`}
            className="auth__input plan-amount__input"
            inputMode="numeric"
            value={yearsText}
            aria-invalid={yearsBad ? true : undefined}
            onChange={(e) => {
              setYearsText(e.target.value);
              const n = parseWholeNumber(e.target.value, YEARS_MIN, YEARS_MAX);
              setYearsBad(n === null);
              if (n !== null) onChange({ ...plan, years: n });
            }}
          />
          {yearsBad ? (
            <span className="auth__error" role="alert">
              Pick {YEARS_MIN} to {YEARS_MAX} years.
            </span>
          ) : null}
        </span>
      </div>
      <p className="sk-card__eyebrow">
        Savings grow {inputs.rateBps / 100}% a year. Set it in{" "}
        <Link to="/insights/later">Later</Link>.
      </p>
      <p className="auth__label" id={`${ids}-route-label`}>
        Money you free up goes to
      </p>
      <fieldset className="segmented plan-route" aria-labelledby={`${ids}-route-label`}>
        <legend className="sr-only">Money you free up goes to</legend>
        {(["debts", "savings"] as const).map((k) => (
          <label className="segmented__option" key={k}>
            <input
              className="segmented__input"
              type="radio"
              name={`${ids}-route`}
              value={k}
              checked={plan.freed_to === k}
              onChange={() => onChange({ ...plan, freed_to: k })}
            />
            {k === "debts" ? "Debts first" : "Savings"}
          </label>
        ))}
      </fieldset>
      {plan.savings_cents !== null || plan.save_cents !== null ? (
        <button
          type="button"
          className="auth__link"
          onClick={() => onChange({ ...plan, savings_cents: null, save_cents: null })}
        >
          Use my numbers again
        </button>
      ) : null}
    </Card>
  );
}
