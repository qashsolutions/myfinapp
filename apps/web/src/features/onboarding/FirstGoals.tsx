import "./firstGoals.css";
import "../goals/goals.css";
import "../entries/entries.css";
import "../auth/auth.css";

import { Button, buttonClass, Card, SentenceBuilder, type SentencePart, Toggle } from "@stackd/ui";
import { useLiveQuery } from "dexie-react-hooks";
import { useEffect, useId, useRef, useState } from "react";
import { Link, useNavigate } from "react-router";
import { ScreenHeader } from "../../app/layout/ScreenHeader.tsx";
import { Word } from "../../app/layout/Word.tsx";
import { useDb } from "../../data/DbProvider.tsx";
import { type Category, type Debt, type Goal, type GoalKind, newId } from "../../data/db.ts";
import {
  addMonths,
  customJar,
  EngineError,
  goalMilestones,
  growGoalPlan,
  parseAmount,
  spendLessBaseline,
} from "../../engine/bridge.ts";
import { formatCents, formatDay, todayIso } from "../../lib/format.ts";
import { parseWholeNumber } from "../../lib/ownValues.ts";
import { PlanLimit } from "../billing/PlanLimit.tsx";
import { ChoiceChips, CustomValueSheet } from "../goals/CustomValueSheet.tsx";
import { monthEnd } from "../goals/GoalBuilder.tsx";
import { GoalScoreboard } from "../goals/GoalScoreboard.tsx";
import { customMessage } from "../goals/goalMessages.ts";
import { growMessage } from "../goals/grow.ts";
import {
  AMOUNTS,
  DEADLINE_MONTHS,
  DEFAULT_MILESTONES_BPS,
  DEFAULT_RETURN_BPS,
  HABIT_DAYS,
  HABIT_WHAT,
  KIND_LABELS,
  PAYOFF_WHAT,
  SPEND_LESS_AMOUNTS,
  WHAT_FOR,
} from "../goals/presets.ts";
import { hasRoomForGoal, useGoalCaps } from "../goals/useGoalCaps.ts";
import { createGoal, ensureMilestones, useGoals } from "../goals/useGoals.ts";
import {
  FIRST_PICKS,
  type FirstPick,
  type FirstShape,
  type FirstWhen,
  growRise,
  placeNewGoals,
  suggestedAmount,
  suggestedName,
  suggestedShape,
  suggestedWhen,
} from "./firstGoals.ts";

const MAX_HABIT_DAYS = 365;
const SUGGESTED = " (suggested)";

type Step = "pick" | "shape" | "order";

const makeId = (pickId: string) => `gfirst-make-${pickId}`;
function focusMake(pickId: string) {
  document.getElementById(makeId(pickId))?.focus();
}

/** The one word an open card leads with: what kind of goal it is. */
const KIND_WORDS: Record<GoalKind, string> = {
  save: "Save",
  payoff: "Pay off",
  spend_less: "Spend less",
  habit: "Habit",
};
interface CardState {
  status: "open" | "made" | "not_now";
  goalId?: string;
  title?: string;
  /** Left out because the plan was full. */
  full?: boolean;
}

/** An amount the engine refuses as too big says so; anything else is the custom jar's words. */
function amountMessage(err: unknown): string {
  return err instanceof EngineError && err.code === "too_large"
    ? "That amount is too large."
    : customMessage(err);
}

async function deadlineOf(when: FirstWhen, today: string): Promise<string | null> {
  if (when.kind === "none") return null;
  if (when.kind === "custom") return when.date;
  return addMonths(today, when.months);
}

/**
 * What matters to you? (`/setup/goals`; owner request, December 9, 2026): the first step of Make
 * Qash yours. Pick what matters, in any order; shape each pick from the builder's suggestions or
 * your own values; then set the order by drag. Nothing is forced: Skip for now is always there.
 * Coming back adds more and never removes a goal.
 */
export function FirstGoals() {
  const { db } = useDb();
  const navigate = useNavigate();
  const ids = useId();
  const today = todayIso();
  const goals = useGoals();
  const caps = useGoalCaps();
  const [step, setStep] = useState<Step>("pick");
  const [picked, setPicked] = useState<FirstPick[]>([]);
  const [own, setOwn] = useState<FirstPick[]>([]);
  const [ownOpen, setOwnOpen] = useState(false);
  const [ownText, setOwnText] = useState("");
  const [shapes, setShapes] = useState<Record<string, FirstShape>>({});
  const [cards, setCards] = useState<Record<string, CardState>>({});
  const [capHit, setCapHit] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ownError, setOwnError] = useState<string | null>(null);
  const firstChip = useRef<HTMLButtonElement>(null);
  const ownInput = useRef<HTMLInputElement>(null);
  const categories = useLiveQuery(
    async () =>
      (await db.categories.where("kind").equals("expense").sortBy("sort")).filter((c) => !c.hidden),
    [db],
  );
  const debts = useLiveQuery(() => db.debts.toArray(), [db]);

  const mine = (goals ?? []).filter((g) => g.group_id === null);
  const already = mine.filter((g) => g.status !== "reached");
  const reached = mine.filter((g) => g.status === "reached");
  const madeHere = new Set(
    Object.values(cards)
      .map((c) => c.goalId)
      .filter((id): id is string => !!id),
  );
  const before = mine.filter((g) => !madeHere.has(g.id));
  const chips = [...FIRST_PICKS, ...own];

  const shown = useRef<Step>("pick");
  useEffect(() => {
    // A heading per step, focused when the step changes, so a screen reader hears where it is.
    if (shown.current === step) return;
    shown.current = step;
    document.getElementById(`${ids}-step`)?.focus();
  }, [step, ids]);

  function toggle(pick: FirstPick) {
    setError(null);
    const on = picked.some((p) => p.id === pick.id);
    if (on) {
      setPicked(picked.filter((p) => p.id !== pick.id));
      // An own name unpicked is gone from the list; a made goal stays made.
      if (pick.own) setOwn(own.filter((p) => p.id !== pick.id));
      return;
    }
    setPicked([...picked, pick]);
    setShapes((s) => (s[pick.id] ? s : { ...s, [pick.id]: suggestedShape(pick) }));
    setCards((c) => (c[pick.id] ? c : { ...c, [pick.id]: { status: "open" } }));
  }

  async function addOwn() {
    setOwnError(null);
    if (ownText.trim() === "") {
      setOwnError("Type a name for your own goal.");
      ownInput.current?.focus();
      return;
    }
    try {
      // The same check as a custom jar's name: 1 to 10 characters, trimmed.
      const r = await customJar(ownText, 1, null, today);
      const name = r.goal.title;
      if (chips.some((c) => c.own && c.name === name)) {
        setOwnError("You have that one already.");
        ownInput.current?.focus();
        return;
      }
      const pick: FirstPick = { id: `own-${newId()}`, label: name, kind: "save", name, own: true };
      setOwn([...own, pick]);
      setOwnText("");
      setError(null);
      setPicked((p) => [...p, pick]);
      setShapes((s) => ({ ...s, [pick.id]: suggestedShape(pick) }));
      setCards((c) => ({ ...c, [pick.id]: { status: "open" } }));
    } catch (err) {
      setOwnError(customMessage(err));
      ownInput.current?.focus();
    }
  }

  function toShape() {
    if (picked.length === 0) {
      setError("Pick one or more. Or skip for now.");
      firstChip.current?.focus();
      return;
    }
    setError(null);
    setStep("shape");
  }

  async function toOrder() {
    const open = picked.find((p) => cards[p.id]?.status === "open");
    if (open) {
      setError(`Make it or say not now: ${shapes[open.id]?.name || open.label}.`);
      focusMake(open.id);
      return;
    }
    const made = picked.map((p) => cards[p.id]?.goalId).filter((id): id is string => !!id);
    if (made.length === 0 && already.length === 0) {
      setError("Make one goal. Or skip for now.");
      const first = picked[0];
      if (first) focusMake(first.id);
      return;
    }
    setError(null);
    await placeNewGoals(db, made);
    setStep("order");
  }

  function planFull() {
    setCapHit(true);
    setCards((c) => {
      const next = { ...c };
      for (const p of picked)
        if (next[p.id]?.status === "open") next[p.id] = { status: "not_now", full: true };
      return next;
    });
  }

  const skip = (
    <Link to="/setup" className={buttonClass({ variant: "ghost", block: true })}>
      Skip for now
    </Link>
  );

  return (
    <>
      <ScreenHeader title="What matters to you?" actions={null} back="/setup" />
      <p className="gfirst__steps" aria-hidden="true">
        {(["pick", "shape", "order"] as const).map((s) => (
          <span key={s} className={`gfirst__dot${s === step ? " gfirst__dot--on" : ""}`} />
        ))}
      </p>
      {step === "pick" ? (
        <section aria-labelledby={`${ids}-step`}>
          <h2 className="gfirst__title" id={`${ids}-step`} tabIndex={-1}>
            Pick what matters
          </h2>
          <p className="gfirst__lead">Everyone's goals are different. Tap any, in any order.</p>
          {already.length > 0 ? (
            <p className="gfirst__already">
              Already yours: {already.map((g) => g.title).join(", ")}
            </p>
          ) : null}
          <ul className="gfirst__picks" aria-label="What matters to you">
            {chips.map((p, i) => {
              const n = picked.findIndex((x) => x.id === p.id);
              return (
                <li key={p.id}>
                  <button
                    type="button"
                    ref={i === 0 ? firstChip : undefined}
                    className={`gfirst__pick${n >= 0 ? " gfirst__pick--on" : ""}`}
                    aria-pressed={n >= 0}
                    onClick={() => toggle(p)}
                  >
                    {n >= 0 ? (
                      <span className="gfirst__num" aria-hidden="true">
                        {n + 1}
                      </span>
                    ) : null}
                    {p.label}
                  </button>
                </li>
              );
            })}
            <li>
              <button
                type="button"
                className={`gfirst__pick${ownOpen ? " gfirst__pick--open" : ""}`}
                aria-expanded={ownOpen}
                onClick={() => {
                  setOwnOpen(!ownOpen);
                  setOwnError(null);
                }}
              >
                Your own
              </button>
            </li>
          </ul>
          {ownOpen ? (
            <div className="gfirst__own">
              <label className="auth__field">
                <span className="auth__label">Name your own, up to 10 characters</span>
                <span className="own-choice__row">
                  <input
                    ref={ownInput}
                    className="auth__input"
                    value={ownText}
                    placeholder="e.g. New bike"
                    onChange={(e) => {
                      setOwnText(e.target.value);
                      setOwnError(null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") void addOwn();
                    }}
                  />
                  <Button size="sm" variant="secondary" onClick={() => void addOwn()}>
                    Add
                  </Button>
                </span>
              </label>
              {ownError ? (
                <p className="auth__error" role="alert">
                  {ownError}
                </p>
              ) : null}
            </div>
          ) : null}
          <p className="sr-only" role="status">
            {picked.length === 0 ? "" : `Picked: ${picked.map((p) => p.label).join(", ")}`}
          </p>
          {error ? (
            <p className="auth__error" role="alert">
              {error}
            </p>
          ) : null}
          <Button block onClick={toShape}>
            Next
          </Button>
          {skip}
        </section>
      ) : null}

      {step === "shape" ? (
        <section aria-labelledby={`${ids}-step`}>
          <h2 className="gfirst__title" id={`${ids}-step`} tabIndex={-1}>
            Shape each one
          </h2>
          <p className="gfirst__lead">Change anything. Or say not now.</p>
          {caps.left !== null && !capHit ? (
            <p className="gfirst__room" role="status">
              Room for {caps.left} more on your plan.
            </p>
          ) : null}
          {capHit ? (
            <PlanLimit>Your plan holds {caps.max} goals. The rest wait as Not now.</PlanLimit>
          ) : null}
          {picked.map((p, i) => (
            <ShapeCard
              key={p.id}
              n={i + 1}
              pick={p}
              shape={shapes[p.id] ?? suggestedShape(p)}
              setShape={(next) => setShapes((s) => ({ ...s, [p.id]: next }))}
              state={cards[p.id] ?? { status: "open" }}
              setState={(next) => {
                setError(null);
                setCards((c) => ({ ...c, [p.id]: next }));
              }}
              categories={categories ?? []}
              debts={debts ?? []}
              today={today}
              capsMax={caps.max}
              onPlanFull={planFull}
            />
          ))}
          {error ? (
            <p className="auth__error" role="alert">
              {error}
            </p>
          ) : null}
          <Button block onClick={() => void toOrder()}>
            Next
          </Button>
          <Button
            block
            variant="secondary"
            onClick={() => {
              setError(null);
              setStep("pick");
            }}
          >
            Back
          </Button>
          {skip}
        </section>
      ) : null}

      {step === "order" ? (
        <section aria-labelledby={`${ids}-step`}>
          <h2 className="gfirst__title" id={`${ids}-step`} tabIndex={-1}>
            Your order
          </h2>
          <p className="gfirst__lead">
            {before.some((g) => g.status !== "reached")
              ? "New ones go after yours."
              : "In the order you tapped."}{" "}
            Drag to change it.
          </p>
          {already.length > 0 ? (
            <GoalScoreboard
              goals={already}
              after={reached.map((g) => g.id)}
              today={today}
              orderOnly
            />
          ) : null}
          <p className="gfirst__lead">Check in monthly. Change it anytime.</p>
          <Button block onClick={() => navigate("/goals")}>
            Done
          </Button>
          <Button block variant="secondary" onClick={() => setStep("shape")}>
            Back
          </Button>
        </section>
      ) : null}
    </>
  );
}

type Blank = "name" | "amount" | "when" | "days" | "category" | null;

/** One pick's card: its kind, a sentence of blanks from the builder, Make it or Not now. */
function ShapeCard({
  n,
  pick,
  shape,
  setShape,
  state,
  setState,
  categories,
  debts,
  today,
  capsMax,
  onPlanFull,
}: {
  n: number;
  pick: FirstPick;
  shape: FirstShape;
  setShape: (s: FirstShape) => void;
  state: CardState;
  setState: (s: CardState) => void;
  categories: Category[];
  debts: Debt[];
  today: string;
  capsMax: number | null;
  onPlanFull: () => void;
}) {
  const { db } = useDb();
  const ids = useId();
  const [open, setOpen] = useState<Blank>(null);
  const [deadline, setDeadline] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const baselineInput = useRef<HTMLInputElement>(null);
  const { kind } = shape;
  const rise = growRise(shape.name);
  const riseBps = rise ?? 0;
  const growing = kind === "save" && shape.grow && rise !== undefined;
  const suggestedCategory = categories.find((c) => c.id === "cat-dining") ?? categories[0];
  const categoryId = shape.categoryId ?? suggestedCategory?.id ?? null;
  const category = categories.find((c) => c.id === categoryId);

  useEffect(() => {
    let alive = true;
    void deadlineOf(shape.when, today).then((d) => {
      if (alive) setDeadline(d);
    });
    return () => {
      alive = false;
    };
  }, [shape.when, today]);

  function set(patch: Partial<FirstShape>) {
    setError(null);
    setShape({ ...shape, ...patch });
  }

  function pickKind(next: GoalKind) {
    if (next === kind) return;
    setError(null);
    setShape({ ...suggestedShape(pick, next), when: shape.when });
  }

  async function make() {
    setError(null);
    if (busy) return;
    setBusy(true);
    try {
      if (!(await hasRoomForGoal(db, capsMax))) {
        onPlanFull();
        return;
      }
      let title = shape.name;
      let baseline: number | null = null;
      let target: number | null = shape.amount;
      let end: string | null = null;
      if (kind === "spend_less") {
        if (!category) {
          setError("Pick a category to spend less on.");
          return;
        }
        title = category.name;
        if (shape.baselineText.trim() === "") {
          setError(`Say what you usually spend on ${category.name}.`);
          baselineInput.current?.focus();
          return;
        }
        try {
          baseline = await spendLessBaseline(await parseAmount(shape.baselineText), []);
        } catch (err) {
          setError(
            err instanceof EngineError && err.code === "too_large"
              ? "That amount is too large."
              : "Enter what you usually spend, like 380.",
          );
          baselineInput.current?.focus();
          return;
        }
        end = await monthEnd(today);
      } else if (kind === "habit") {
        target = null;
      } else {
        end = await deadlineOf(shape.when, today);
        try {
          await customJar("Jar", shape.amount, end, today);
        } catch (err) {
          setError(amountMessage(err));
          return;
        }
        if (growing) {
          if (!end) {
            setError("A goal that grows needs a date.");
            return;
          }
          try {
            target = (
              await growGoalPlan({
                today_cost_cents: shape.amount,
                cost_rise_bps: riseBps,
                return_bps: DEFAULT_RETURN_BPS,
                saved_cents: 0,
                as_of: today,
                target_date: end,
              })
            ).future_cost_cents;
          } catch (err) {
            setError(growMessage(err));
            return;
          }
        }
      }
      const milestones = kind === "save" ? DEFAULT_MILESTONES_BPS : [];
      const goal: Goal = await createGoal(db, {
        kind,
        title,
        target_cents: target,
        target_days: kind === "habit" ? shape.days : null,
        label: kind === "habit" ? title : null,
        category_id: kind === "spend_less" ? categoryId : null,
        start_date: today,
        end_date: end,
        baseline_cents: baseline,
        group_id: null,
        household_id: null,
        cadence: null,
        per_period_cents: null,
        is_ongoing: false,
        paused_at: null,
        pauses: [],
        priority: null,
        why_text: null,
        milestones_bps: milestones,
        grow: growing
          ? {
              today_cents: shape.amount,
              cost_rise_bps: riseBps,
              return_bps: DEFAULT_RETURN_BPS,
              priced_on: today,
            }
          : null,
      });
      if (milestones.length > 0 && goal.target_cents)
        await ensureMilestones(
          db,
          goal,
          await goalMilestones(goal.target_cents, 0, goal.milestones_bps ?? []),
        );
      setState({ status: "made", goalId: goal.id, title: goal.title });
    } catch (err) {
      setError(amountMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function commitName(text: string): Promise<string | null> {
    try {
      const r = await customJar(text, 1, null, today);
      set({ name: r.goal.title, grow: false });
      return null;
    } catch (err) {
      return customMessage(err);
    }
  }

  async function commitAmount(text: string): Promise<string | null> {
    try {
      const cents = await parseAmount(text);
      const r = await customJar("Jar", cents, null, today);
      set({ amount: r.goal.target_cents });
      return null;
    } catch (err) {
      return amountMessage(err);
    }
  }

  async function commitDate(text: string): Promise<string | null> {
    try {
      const r = await customJar("Jar", shape.amount, text, today);
      const date = r.goal.end_date ?? text;
      if (growing) {
        try {
          await growGoalPlan({
            today_cost_cents: shape.amount,
            cost_rise_bps: riseBps,
            return_bps: DEFAULT_RETURN_BPS,
            saved_cents: 0,
            as_of: today,
            target_date: date,
          });
        } catch (err) {
          return growMessage(err);
        }
      }
      set({ when: { kind: "custom", date } });
      return null;
    } catch (err) {
      return customMessage(err);
    }
  }

  const label = (v: string, text: string, suggested: string) =>
    [v, v === suggested ? `${text}${SUGGESTED}` : text] as [string, string];
  const sName = suggestedName(pick, kind);
  const namePresets = kind === "payoff" ? PAYOFF_WHAT : kind === "habit" ? HABIT_WHAT : WHAT_FOR;
  const nameOptions: Array<[string, string]> = [
    label(sName, sName, sName),
    ...namePresets.filter((w) => w !== sName).map((w) => [w, w] as [string, string]),
    ...(kind === "payoff" ? debts.map((d) => [`debt:${d.id}`, d.label] as [string, string]) : []),
  ];
  const sAmount = suggestedAmount(kind);
  const amountOptions = (kind === "spend_less" ? SPEND_LESS_AMOUNTS : AMOUNTS).map((a) =>
    label(String(a), formatCents(a), String(sAmount)),
  );
  const sWhen = suggestedWhen(pick);
  const sWhenValue = sWhen.kind === "months" ? String(sWhen.months) : "none";
  const whenValue =
    shape.when.kind === "months"
      ? String(shape.when.months)
      : shape.when.kind === "none"
        ? "none"
        : "";

  const amountBlank: SentencePart = {
    key: "amount",
    label: growing ? `${formatCents(shape.amount)} today` : formatCents(shape.amount),
    change: "Change amount",
    onClick: () => setOpen("amount"),
  };
  const whenBlank: SentencePart = {
    key: "when",
    label: deadline ? formatDay(deadline) : "no date",
    change: "Change date",
    onClick: () => setOpen("when"),
  };
  const nameBlank: SentencePart = {
    key: "name",
    label: shape.name,
    change: kind === "habit" ? "Change what" : "Change name",
    onClick: () => setOpen("name"),
  };
  const parts: SentencePart[] =
    kind === "save"
      ? growing
        ? ["Save for ", nameBlank, ", costing ", amountBlank, " by ", whenBlank]
        : ["Save ", amountBlank, " for ", nameBlank, " by ", whenBlank]
      : kind === "payoff"
        ? ["Pay off ", amountBlank, " on ", nameBlank, " by ", whenBlank]
        : kind === "spend_less"
          ? [
              "Spend ",
              amountBlank,
              " less on ",
              {
                key: "category",
                label: category?.name ?? "a category",
                change: "Change category",
                onClick: () => setOpen("category"),
              },
              " this month",
            ]
          : [
              "Do ",
              {
                key: "days",
                label: `${shape.days} days`,
                change: "Change days",
                onClick: () => setOpen("days"),
              },
              " of ",
              nameBlank,
              ", from today",
            ];

  const word =
    state.status === "made" ? "Done" : state.status === "not_now" ? "Not now" : KIND_WORDS[kind];
  return (
    <Card as="section" aria-labelledby={`${ids}-h`} className="gfirst__card">
      <Word>{word}</Word>
      <h3 className="sk-card__title gfirst__card-title" id={`${ids}-h`}>
        <span className="gfirst__num" aria-hidden="true">
          {n}
        </span>
        {pick.label}
      </h3>
      {state.status === "made" ? (
        <p className="sk-card__eyebrow">{state.title} is on your goals.</p>
      ) : state.status === "not_now" ? (
        <>
          <p className="sk-card__eyebrow">
            {state.full ? "Your plan is full for now." : "Left out for now."}
          </p>
          <Button size="sm" variant="secondary" onClick={() => setState({ status: "open" })}>
            Bring it back
          </Button>
        </>
      ) : (
        <>
          <ChoiceChips
            name={`${ids}-kind`}
            options={(Object.keys(KIND_LABELS) as GoalKind[]).map((k) =>
              label(k, KIND_LABELS[k], pick.kind),
            )}
            value={kind}
            onPick={(v) => pickKind(v as GoalKind)}
          />
          <SentenceBuilder parts={parts} />
          {kind === "save" && rise !== undefined ? (
            <Toggle
              checked={shape.grow}
              onChange={(on) => set({ grow: on })}
              label="Grows over time"
              description="The cost rises each year. Your savings can grow."
            />
          ) : null}
          {kind === "spend_less" ? (
            <label className="auth__field">
              <span className="auth__label">Usual monthly spend on {category?.name ?? "it"}</span>
              <input
                ref={baselineInput}
                className="auth__input"
                inputMode="decimal"
                placeholder="380.00"
                value={shape.baselineText}
                onChange={(e) => set({ baselineText: e.target.value })}
              />
            </label>
          ) : null}
          {error ? (
            <p className="auth__error" role="alert">
              {error}
            </p>
          ) : null}
          <div className="gfirst__actions">
            <Button id={makeId(pick.id)} onClick={() => void make()} disabled={busy}>
              Make it
            </Button>
            <Button
              variant="secondary"
              onClick={() => {
                setError(null);
                setState({ status: "not_now" });
              }}
            >
              Not now
            </Button>
            <Button
              variant="ghost"
              onClick={() => {
                setError(null);
                setShape(suggestedShape(pick));
              }}
            >
              Back to suggested
            </Button>
          </div>
        </>
      )}

      <CustomValueSheet
        open={open === "name"}
        onClose={() => setOpen(null)}
        title={
          kind === "habit"
            ? "What will you do?"
            : kind === "payoff"
              ? "Which one?"
              : "What's it for?"
        }
        name={`${ids}-name`}
        options={nameOptions}
        value={shape.name}
        onPick={(v) => {
          const debt = v.startsWith("debt:") ? debts.find((d) => `debt:${d.id}` === v) : null;
          if (debt)
            set({
              name: debt.label,
              amount: debt.balance_cents > 0 ? debt.balance_cents : shape.amount,
            });
          else set({ name: v, grow: kind === "save" && growRise(v) !== undefined });
        }}
        custom={{
          label: "Or name your own",
          placeholder: "e.g. New laptop",
          type: "text",
          commit: commitName,
        }}
      />
      <CustomValueSheet
        open={open === "amount"}
        onClose={() => setOpen(null)}
        title="How much?"
        name={`${ids}-amount`}
        options={amountOptions}
        value={String(shape.amount)}
        onPick={(v) => set({ amount: Number(v) })}
        custom={{
          label: "Or any amount",
          placeholder: "1,500",
          type: "decimal",
          commit: commitAmount,
        }}
      />
      <CustomValueSheet
        open={open === "when"}
        onClose={() => setOpen(null)}
        title="By when?"
        name={`${ids}-when`}
        options={[
          ...DEADLINE_MONTHS.map((m) => label(String(m), `In ${m} months`, sWhenValue)),
          label("none", "No date", sWhenValue),
        ]}
        value={whenValue}
        onPick={(v) =>
          set({ when: v === "none" ? { kind: "none" } : { kind: "months", months: Number(v) } })
        }
        custom={{ label: "Or pick a date", type: "date", min: today, commit: commitDate }}
      />
      <CustomValueSheet
        open={open === "days"}
        onClose={() => setOpen(null)}
        title="How many days?"
        name={`${ids}-days`}
        options={HABIT_DAYS.map((d) => label(String(d), `${d} days`, String(HABIT_DAYS[0])))}
        value={String(shape.days)}
        onPick={(v) => set({ days: Number(v) })}
        custom={{
          label: "Or any number of days",
          placeholder: `1 to ${MAX_HABIT_DAYS}`,
          type: "decimal",
          commit: async (text) => {
            const d = parseWholeNumber(text, 1, MAX_HABIT_DAYS);
            if (d === null) return `Pick 1 to ${MAX_HABIT_DAYS} days, a whole number.`;
            set({ days: d });
            return null;
          },
        }}
      />
      <CustomValueSheet
        open={open === "category"}
        onClose={() => setOpen(null)}
        title="Spend less on what?"
        name={`${ids}-category`}
        options={categories.map((c) => label(c.id, c.name, suggestedCategory?.id ?? ""))}
        value={categoryId ?? ""}
        onPick={(v) => set({ categoryId: v })}
      />
    </Card>
  );
}
