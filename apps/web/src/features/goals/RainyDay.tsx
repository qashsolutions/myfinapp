import { addDays, iso, parseDate } from "@stackd/rules/dates";
import { Button, Card, Sheet } from "@stackd/ui";
import { useLiveQuery } from "dexie-react-hooks";
import { useId, useState } from "react";
import { Link } from "react-router";
import { Word } from "../../app/layout/Word.tsx";
import { useDb } from "../../data/DbProvider.tsx";
import { type Goal, ignoreClosed } from "../../data/db.ts";
import { parseAmount } from "../../engine/bridge.ts";
import { formatCents, todayIso } from "../../lib/format.ts";
import { PlanLimit } from "../billing/PlanLimit.tsx";
import { ChipsOrOwn } from "./CustomValueSheet.tsx";
import { useGoalCaps } from "./useGoalCaps.ts";
import { createGoal, useGoals } from "./useGoals.ts";

/**
 * Rainy day funds (owner, December 1, 2026: "are we encouraging users to save for a rainy day:
 * car repair, house repair, any minor hospital visit ... we only guide and coach, finally they
 * decide"). Three small jars Qash suggests, each with a starting amount a month and a goal the
 * person changes before anything is made; Not now hides the card for 30 days.
 */
export const RAINY = [
  { title: "Car repair", line: "Tires, brakes, a battery.", monthly: 5000, target: 100000 },
  { title: "Home fix", line: "A leak, a broken heater.", monthly: 5000, target: 150000 },
  { title: "Medical", line: "Copays and out of pocket.", monthly: 2500, target: 100000 },
] as const;
const HIDDEN_UNTIL = "rainy_day.hidden_until";
const AMOUNT_TEXT = /^\$?\d[\d,]*(\.\d{1,2})?$/;
const asText = (cents: number) => (cents / 100).toFixed(2);

export type Rainy = (typeof RAINY)[number];

const RAINY_TITLES = new Set<string>(RAINY.map((r) => r.title.toLowerCase()));
/** A jar made from one of the three (by its name), grouped at the end of What matters to you. */
export function isRainyJar(goal: Goal): boolean {
  return RAINY_TITLES.has(goal.title.toLowerCase());
}

/**
 * The three still to start, unless Not now hid them (30 days) or all exist; null while loading.
 * Shared by this card on Goals and What matters to you on Home (December 10, 2026).
 */
export function useRainyOffer(): { missing: Rainy[]; capped: boolean; notNow: () => void } | null {
  const { db } = useDb();
  const goals = useGoals();
  const caps = useGoalCaps();
  const today = todayIso();
  const hiddenUntil = useLiveQuery(
    async () => ((await db.settings.get(HIDDEN_UNTIL))?.value as string | undefined) ?? null,
    [db],
  );
  if (goals === undefined || hiddenUntil === undefined) return null;
  const has = (title: string) =>
    goals.some((g) => g.status !== "archived" && g.title.toLowerCase() === title.toLowerCase());
  const missing = hiddenUntil && hiddenUntil > today ? [] : RAINY.filter((r) => !has(r.title));
  return {
    missing,
    capped: caps.left === 0,
    notNow: () => {
      void db.settings
        .put({
          key: HIDDEN_UNTIL,
          value: iso(addDays(parseDate(today), 30)),
          updated_at: new Date().toISOString(),
        })
        .catch(ignoreClosed);
    },
  };
}

export function RainyDayCard() {
  const { db } = useDb();
  const goals = useGoals();
  const caps = useGoalCaps();
  const today = todayIso();
  const hiddenUntil = useLiveQuery(
    async () => ((await db.settings.get(HIDDEN_UNTIL))?.value as string | undefined) ?? null,
    [db],
  );
  const [starting, setStarting] = useState<Rainy | null>(null);
  if (goals === undefined || hiddenUntil === undefined) return null;
  if (hiddenUntil && hiddenUntil > today) return null;
  const has = (title: string) =>
    goals.find((g) => g.status !== "archived" && g.title.toLowerCase() === title.toLowerCase());
  if (RAINY.every((r) => has(r.title))) return null;

  return (
    <Card as="section" aria-labelledby="rainy-h">
      <Word>Ready?</Word>
      <h2 className="sk-card__title" id="rainy-h">
        Rainy day funds
      </h2>
      <p>Surprises cost less with a jar.</p>
      <ul className="found-rows" aria-label="Rainy day funds">
        {RAINY.map((r) => {
          const jar = has(r.title);
          return (
            <li key={r.title} className="rainy-row">
              <span className="found-row__text">
                <span className="found-row__name">{r.title}</span>
                <span className="found-row__meta">{r.line}</span>
              </span>
              {jar ? (
                <Link to={`/goals/${jar.id}`} className="auth__link">
                  Started
                </Link>
              ) : (
                <Button size="sm" variant="secondary" onClick={() => setStarting(r)}>
                  Start
                </Button>
              )}
            </li>
          );
        })}
      </ul>
      <Button
        size="sm"
        variant="ghost"
        onClick={() => {
          void db.settings
            .put({
              key: HIDDEN_UNTIL,
              value: iso(addDays(parseDate(today), 30)),
              updated_at: new Date().toISOString(),
            })
            .catch(ignoreClosed);
        }}
      >
        Not now
      </Button>
      <StartSheet rainy={starting} capped={caps.left === 0} onClose={() => setStarting(null)} />
    </Card>
  );
}

export function StartSheet({
  rainy,
  capped,
  onClose,
}: {
  rainy: Rainy | null;
  capped: boolean;
  onClose: () => void;
}) {
  const { db } = useDb();
  const ids = useId();
  const [monthly, setMonthly] = useState("");
  const [target, setTarget] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [shown, setShown] = useState<Rainy | null>(null);
  if (rainy && rainy !== shown) {
    setShown(rainy);
    setMonthly(asText(rainy.monthly));
    setTarget(asText(rainy.target));
    setError(null);
  }
  const own = (example: string) => ({
    label: "Or your own",
    placeholder: example,
    inputMode: "decimal" as const,
    parse: (text: string) =>
      AMOUNT_TEXT.test(text.trim()) && Number(text.replace(/[$,]/g, "")) > 0
        ? { value: text.trim().replace(/[$,]/g, "") }
        : { error: `Enter an amount, like ${example}.` },
  });
  const chips = (suggested: number, more: number[]): Array<[string, string]> =>
    [suggested, ...more]
      .filter((c, i, all) => all.indexOf(c) === i)
      .map((c) => [asText(c), formatCents(c)]);

  async function start() {
    if (!rainy) return;
    setError(null);
    let per: number;
    let goal: number;
    try {
      per = await parseAmount(monthly);
      goal = await parseAmount(target);
    } catch {
      setError("Enter amounts, like 50 and 1,000.");
      return;
    }
    if (per <= 0 || goal <= 0) {
      setError("Enter amounts, like 50 and 1,000.");
      return;
    }
    await createGoal(db, {
      kind: "save",
      title: rainy.title,
      target_cents: goal,
      target_days: null,
      label: null,
      category_id: null,
      start_date: todayIso(),
      end_date: null,
      baseline_cents: null,
      group_id: null,
      cadence: "monthly",
      per_period_cents: per,
    });
    onClose();
  }

  return (
    <Sheet open={rainy !== null} onClose={onClose} title={rainy ? `Start ${rainy.title}` : "Start"}>
      {capped ? (
        <PlanLimit>Your plan's jars are all in use.</PlanLimit>
      ) : rainy ? (
        <>
          <ChipsOrOwn
            name={`${ids}-monthly`}
            legend="How much a month"
            options={chips(rainy.monthly, [2500, 5000, 10000])}
            value={monthly}
            onPick={setMonthly}
            own={own("40")}
          />
          <ChipsOrOwn
            name={`${ids}-target`}
            legend="Save up to"
            options={chips(rainy.target, [50000, 100000, 200000])}
            value={target}
            onPick={setTarget}
            own={own("1,500")}
          />
          {error ? (
            <p className="auth__error" role="alert">
              {error}
            </p>
          ) : null}
          <Button block onClick={() => void start()}>
            Start {rainy.title}
          </Button>
        </>
      ) : null}
    </Sheet>
  );
}
