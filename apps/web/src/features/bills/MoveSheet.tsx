import { Button, Sheet } from "@stackd/ui";
import { useLiveQuery } from "dexie-react-hooks";
import { useEffect, useId, useState } from "react";
import { useDb } from "../../data/DbProvider.tsx";
import { ignoreClosed } from "../../data/db.ts";
import { parseAmount, whatIfDebt } from "../../engine/bridge.ts";
import { formatCents, formatMonth, todayIso } from "../../lib/format.ts";
import { showUndo } from "../entries/undoToast.ts";
import { useLookups } from "../entries/useEntries.ts";
import { ChipsOrOwn, ChoiceChips } from "../goals/CustomValueSheet.tsx";
import { firstDebt } from "./debtAdvice.ts";
import { debtInputs, EXTRA_SETTING, ORDER_SETTING, usePlanDebts } from "./debtPlan.ts";

/** Amounts offered before the person types their own (owner, December 1, 2026). */
export const MOVE_AMOUNTS = [2500, 5000, 10000];
const AMOUNT_TEXT = /^\$?\d[\d,]*(\.\d{1,2})?$/;

/**
 * Move money to a debt (owner, December 1, 2026: "give control to the user while we provide our
 * reco. we don't decide for the user but suggest"). Qash suggests where from (a category over
 * plan or usual first, then the person's biggest spending last month), how much (the amount over,
 * then round amounts, or their own) and where to (the debt first in their order); the person
 * picks each and sees what it buys on that debt before anything changes. "Add to my plan" adds
 * the amount to the payoff plan's monthly extra, with Undo; planning less for the category is a
 * separate box, off until ticked.
 */
export function MoveSheet({
  open,
  onClose,
  suggestion,
  topCategories,
}: {
  open: boolean;
  onClose: () => void;
  /** The category and amount over plan or usual, when there is one. */
  suggestion: { category_id: string | null; amount_cents: number; why: string } | null;
  /** The person's biggest spending last month, most first (category ids). */
  topCategories: string[];
}) {
  const { db } = useDb();
  const ids = useId();
  const lookups = useLookups();
  const plan = usePlanDebts();
  const order =
    useLiveQuery(
      async () =>
        ((await db.settings.get(ORDER_SETTING))?.value as "avalanche" | "snowball" | undefined) ??
        "avalanche",
      [db],
    ) ?? "avalanche";
  const live = (plan?.debts ?? []).filter((d) => d.balance_cents > 0);
  const first = firstDebt(live, order);

  const [from, setFrom] = useState("");
  const [amount, setAmount] = useState("");
  const [to, setTo] = useState("");
  const [planLess, setPlanLess] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    setFrom(suggestion?.category_id ?? topCategories[0] ?? "");
    setAmount(suggestion ? (suggestion.amount_cents / 100).toFixed(2) : (5000 / 100).toFixed(2));
    setTo(first?.id ?? "");
    setPlanLess(false);
    setError(null);
  }, [open, suggestion, topCategories, first?.id]);

  const name = (id: string) => lookups?.categories.get(id)?.name ?? "A category";
  const fromOptions: Array<[string, string]> = [
    ...(suggestion?.category_id ? [suggestion.category_id] : []),
    ...topCategories,
  ]
    .filter((id, i, all) => all.indexOf(id) === i)
    .slice(0, 4)
    .map((id) => [
      id,
      id === suggestion?.category_id ? `${name(id)} · ${suggestion.why}` : name(id),
    ]);
  const amountOptions: Array<[string, string]> = [
    ...(suggestion ? [suggestion.amount_cents] : []),
    ...MOVE_AMOUNTS,
  ]
    .filter((c, i, all) => all.indexOf(c) === i)
    .map((c) => [(c / 100).toFixed(2), formatCents(c)]);
  const toOptions: Array<[string, string]> = live.map((d) => [
    d.id,
    d.id === first?.id ? `${d.label} · first in your order` : d.label,
  ]);

  // What it buys on that debt: the debt alone, its own payment plus the amount (What if's
  // "one loan", the same rule).
  const [effect, setEffect] = useState<{
    cents: number;
    month: string | null;
    sooner: number | null;
    saved: number | null;
    stalled: boolean;
  } | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `live` is rebuilt each render; `plan` stands for it
  useEffect(() => {
    setEffect(null);
    const debt = live.find((d) => d.id === to);
    if (!open || !debt || !AMOUNT_TEXT.test(amount.trim())) return;
    let alive = true;
    void (async () => {
      const cents = await parseAmount(amount);
      if (cents <= 0) return;
      const r = await whatIfDebt(debtInputs([debt]), 0, cents, todayIso(), order);
      if (alive)
        setEffect({
          cents,
          month: r.after.debt_free_month,
          sooner: r.months_sooner,
          saved: r.interest_saved_cents,
          stalled: r.status === "stalled",
        });
    })().catch(ignoreClosed);
    return () => {
      alive = false;
    };
  }, [open, to, amount, order, plan]);

  const debt = live.find((d) => d.id === to) ?? null;
  const thisMonth = todayIso().slice(0, 7);
  const line = useLiveQuery(async () => {
    if (!from) return null;
    const budget = await db.budgets.where("month").equals(thisMonth).first();
    if (!budget || budget.method !== "zero_based") return null;
    return (
      (await db.budget_lines
        .filter((l) => l.budget_id === budget.id && l.category_id === from)
        .first()) ?? null
    );
  }, [db, from, thisMonth]);

  async function add() {
    setError(null);
    if (!from) return setError("Pick where it comes from.");
    if (!effect) return setError("Enter an amount, like 50.");
    if (!debt) return setError("Pick a debt.");
    const stamp = new Date().toISOString();
    const before = ((await db.settings.get(EXTRA_SETTING))?.value as number | undefined) ?? 0;
    const lineBefore = line?.planned_cents ?? null;
    await db.settings.put({ key: EXTRA_SETTING, value: before + effect.cents, updated_at: stamp });
    if (planLess && line)
      await db.budget_lines.update(line.id, {
        planned_cents: Math.max(0, line.planned_cents - effect.cents),
      });
    showUndo(`${formatCents(effect.cents)} a month added to your plan`, () => {
      void db.settings.put({
        key: EXTRA_SETTING,
        value: before,
        updated_at: new Date().toISOString(),
      });
      if (planLess && line && lineBefore !== null)
        void db.budget_lines.update(line.id, { planned_cents: lineBefore });
    });
    onClose();
  }

  return (
    <Sheet open={open} onClose={onClose} title="Move money to a debt">
      <p className="auth__label">From</p>
      <ChoiceChips name={`${ids}-from`} options={fromOptions} value={from} onPick={setFrom} />
      <ChipsOrOwn
        name={`${ids}-amount`}
        legend="How much a month"
        options={amountOptions}
        value={amount}
        onPick={setAmount}
        own={{
          label: "Or your own",
          placeholder: "75",
          inputMode: "decimal",
          parse: (text) =>
            AMOUNT_TEXT.test(text.trim()) && Number(text.replace(/[$,]/g, "")) > 0
              ? { value: text.trim().replace(/[$,]/g, "") }
              : { error: "Enter an amount, like 75." },
        }}
      />
      <p className="auth__label">To</p>
      <ChoiceChips name={`${ids}-to`} options={toOptions} value={to} onPick={setTo} />
      {effect && debt ? (
        <p className="move-effect" role="status">
          {effect.stalled
            ? `${debt.label}: still not paid off at this amount.`
            : `${debt.label} paid off by ${formatMonth(`${effect.month}-01`)}. ${
                effect.sooner
                  ? `${effect.sooner} ${effect.sooner === 1 ? "month" : "months"} sooner, `
                  : ""
              }${formatCents(effect.saved ?? 0)} less interest.`}
        </p>
      ) : null}
      {debt && first && debt.id !== first.id ? (
        <p className="field__hint">Your plan puts extra on {first.label} first.</p>
      ) : null}
      {line ? (
        <label className="move-less">
          <input
            type="checkbox"
            checked={planLess}
            onChange={(e) => setPlanLess(e.target.checked)}
          />
          <span>
            Plan {effect ? formatCents(effect.cents) : "it"} less for {name(from)} this month
          </span>
        </label>
      ) : null}
      {error ? (
        <p className="auth__error" role="alert">
          {error}
        </p>
      ) : null}
      <Button block onClick={() => void add()}>
        Add to my plan
      </Button>
    </Sheet>
  );
}
