import { Button, SentenceBuilder, type SentencePart, Toggle } from "@stackd/ui";
import { useLiveQuery } from "dexie-react-hooks";
import { useEffect, useId, useRef, useState } from "react";
import { useDb } from "../../data/DbProvider.tsx";
import type { Goal, GoalKind } from "../../data/db.ts";
import {
  addMonths,
  customJar,
  EngineError,
  goalMilestones,
  growGoalPlan,
  parseAmount,
  spendLessBaseline,
} from "../../engine/bridge.ts";
import { formatCents, formatDay } from "../../lib/format.ts";
import { parseWholeNumber } from "../../lib/ownValues.ts";
import { ChoiceChips, CustomValueSheet } from "../goals/CustomValueSheet.tsx";
import { monthEnd } from "../goals/GoalBuilder.tsx";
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
import { hasRoomForGoal } from "../goals/useGoalCaps.ts";
import { createGoal, ensureMilestones } from "../goals/useGoals.ts";
import {
  growRise,
  type JarShape,
  type JarWhen,
  type PriorityPick,
  suggestedAmount,
  suggestedName,
  suggestedShape,
  suggestedWhen,
} from "./shape.ts";

const MAX_HABIT_DAYS = 365;
const SUGGESTED = " (suggested)";

/** An amount the engine refuses as too big says so; anything else is the custom jar's words. */
function amountMessage(err: unknown): string {
  return err instanceof EngineError && err.code === "too_large"
    ? "That amount is too large."
    : customMessage(err);
}

async function deadlineOf(when: JarWhen, today: string): Promise<string | null> {
  if (when.kind === "none") return null;
  if (when.kind === "custom") return when.date;
  return addMonths(today, when.months);
}

type Blank = "name" | "amount" | "when" | "days" | "category" | null;

/**
 * Make a jar from a priority (What matters to you, December 9, 2026): its kind (changeable), the
 * goal builder's sentence of blanks, each prefilled with a suggestion marked "(suggested)" and
 * open to the person's own value, checked by the engine. Make it, Not now or Back to suggested.
 * The plan's cap is checked at Make it.
 */
export function ShapeJar({
  pick,
  today,
  capsMax,
  onMade,
  onNotNow,
  onPlanFull,
}: {
  pick: PriorityPick;
  today: string;
  capsMax: number | null;
  onMade: (goal: Goal) => void | Promise<void>;
  onNotNow: () => void;
  onPlanFull: () => void;
}) {
  const [shape, setShape] = useState<JarShape>(() => suggestedShape(pick));
  const { db } = useDb();
  const categories =
    useLiveQuery(
      async () =>
        (await db.categories.where("kind").equals("expense").sortBy("sort")).filter(
          (c) => !c.hidden,
        ),
      [db],
    ) ?? [];
  const debts = useLiveQuery(() => db.debts.toArray(), [db]) ?? [];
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

  function set(patch: Partial<JarShape>) {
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
      await onMade(goal);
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

  return (
    <div className="prio-shape">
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
      <div className="prio__actions">
        <Button onClick={() => void make()} disabled={busy}>
          Make it
        </Button>
        <Button
          variant="secondary"
          onClick={() => {
            setError(null);
            onNotNow();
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
    </div>
  );
}
