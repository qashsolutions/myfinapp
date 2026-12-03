import { Card } from "@stackd/ui";
import { useLiveQuery } from "dexie-react-hooks";
import { type ReactNode, useEffect, useId, useState } from "react";
import { Link } from "react-router";
import { Word } from "../../app/layout/Word.tsx";
import { useDb } from "../../data/DbProvider.tsx";
import {
  type DebtInput,
  type NetWorthProjection,
  netWorthProjection,
  type PayoffOrder,
  type ProjectedAsset,
  parseAmount,
} from "../../engine/bridge.ts";
import { formatCents, formatWholeDollars } from "../../lib/format.ts";
import { parseWholeNumber } from "../../lib/ownValues.ts";
import { ChipsOrOwn } from "../goals/CustomValueSheet.tsx";
import type { LaterPlan } from "../later/useLaterPlan.ts";
import { reachOf } from "../networth/ReachAhead.tsx";
import { useNetWorth } from "../networth/useNetWorth.ts";
import { ProjectionChart } from "./ProjectionChart.tsx";

/** Suggested yearly rates (the signed-off 3 / 5 / 7%, plus none); any own rate too. */
export const RATE_CHOICES: Array<[string, string]> = [
  ["0", "0%"],
  ["300", "3%"],
  ["500", "5%"],
  ["700", "7%"],
];
export const YEAR_CHOICES = [5, 10, 20, 30];
export const MAX_YEARS = 100;

/** "4.5" or "4.5%" → 450 basis points, 0 to 100%; null for anything else. No floats. */
export function parseRate(text: string): number | null {
  const m = /^\s*([0-9]{1,3})(?:\.([0-9]{1,2}))?\s*%?\s*$/.exec(text);
  if (!m) return null;
  const bps = Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0"));
  return bps <= 10000 ? bps : null;
}

export function rateText(bps: number): string {
  const whole = Math.trunc(bps / 100);
  const rest = bps % 100;
  return rest === 0 ? `${whole}%` : `${whole}.${String(rest).padStart(2, "0").replace(/0$/, "")}%`;
}

/** Whole dollars with a sign, for a headline ("-$4,200"); details keep the cents. */
export function signedDollars(cents: number): string {
  return `${cents < 0 ? "-" : ""}${formatWholeDollars(cents)}`;
}

/** One amount box read by the engine when it's left or Enter is pressed. */
export function MoneyBox({
  label,
  cents,
  onChange,
  help,
}: {
  label: string;
  cents: number;
  onChange: (cents: number) => void;
  help?: string;
}) {
  const id = useId();
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const shown = text ?? (cents > 0 ? (cents / 100).toFixed(2).replace(/\.00$/, "") : "");
  async function commit() {
    if (text === null) return;
    const t = text.trim();
    if (t === "") {
      setError(null);
      setText(null);
      onChange(0);
      return;
    }
    try {
      const c = await parseAmount(t);
      if (c < 0) throw new Error("negative");
      setError(null);
      setText(null);
      onChange(c);
    } catch {
      setError("Enter an amount like 250.");
    }
  }
  return (
    <div className="wi-field">
      <label className="auth__label" htmlFor={id}>
        {label}
      </label>
      <div className="wi-input">
        <span className="wi-input__unit" aria-hidden="true">
          $
        </span>
        <input
          id={id}
          className="auth__input"
          inputMode="decimal"
          value={shown}
          placeholder="0"
          aria-describedby={help ? `${id}-help` : undefined}
          onChange={(e) => {
            setText(e.target.value);
            setError(null);
          }}
          onBlur={() => void commit()}
          onKeyDown={(e) => {
            if (e.key === "Enter") void commit();
          }}
        />
      </div>
      {help ? (
        <p className="wi-field__help" id={`${id}-help`}>
          {help}
        </p>
      ) : null}
      {error ? (
        <p className="auth__error" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export function RatePicker({
  legend,
  bps,
  onChange,
}: {
  legend: string;
  bps: number;
  onChange: (bps: number) => void;
}) {
  const name = useId();
  return (
    <ChipsOrOwn
      name={name}
      legend={legend}
      options={RATE_CHOICES}
      value={String(bps)}
      display={(v) => rateText(Number(v))}
      onPick={(v) => onChange(Number(v))}
      own={{
        label: `Your own rate: ${legend}`,
        placeholder: "Your own %",
        inputMode: "decimal",
        parse: (t) => {
          const r = parseRate(t);
          return r === null ? { error: "A rate from 0 to 100%." } : { value: String(r) };
        },
      }}
    />
  );
}

export function YearsPicker({
  years,
  onChange,
  extra,
}: {
  years: number;
  onChange: (years: number) => void;
  /** One more chip, such as the years to the person's retirement age. */
  extra?: [number, string] | null;
}) {
  const name = useId();
  const options: Array<[string, string]> = YEAR_CHOICES.map((y) => [String(y), `${y} years`]);
  if (extra) {
    const at = options.findIndex(([v]) => v === String(extra[0]));
    if (at >= 0) options[at] = [String(extra[0]), extra[1]];
    else options.push([String(extra[0]), extra[1]]);
  }
  return (
    <ChipsOrOwn
      name={name}
      legend="How far ahead"
      options={options}
      value={String(years)}
      display={(v) => `${v} years`}
      onPick={(v) => onChange(Number(v))}
      own={{
        label: "Your own number of years",
        placeholder: "Years",
        parse: (t) => {
          const n = parseWholeNumber(t, 1, MAX_YEARS);
          return n === null ? { error: `From 1 to ${MAX_YEARS} years.` } : { value: String(n) };
        },
      }}
    />
  );
}

/** The answer: one word, the big number, one line, the chart, then the details. */
export function Answer({
  label,
  word,
  headline,
  unit,
  line,
  chart,
  details,
}: {
  label: string;
  word: string;
  headline: string;
  unit?: string;
  line: string;
  chart?: ReactNode;
  details?: string[];
}) {
  return (
    <Card as="section" aria-label={label} className="wi-answer">
      <Word>{word}</Word>
      <p className="sk-card__hero" role="status">
        {headline}
        {unit ? <span className="sk-card__hero-unit"> {unit}</span> : null}
      </p>
      <p className="wi-answer__line">{line}</p>
      {chart}
      {details?.length ? (
        <ul className="wi-answer__details">
          {details.map((d) => (
            <li key={d}>{d}</li>
          ))}
        </ul>
      ) : null}
    </Card>
  );
}

const year = (p: { month: string }) => p.month.slice(0, 4);

/** What counts as savings today: cash, savings, investments and retirement on Net worth. */
function useSavedToday(today: string): number | null {
  const { summary, loading } = useNetWorth(today);
  if (loading || !summary) return null;
  return reachOf(summary)
    .filter((r) => r.key !== "other")
    .reduce((n, r) => n + Math.max(0, r.cents), 0);
}

/**
 * How much will I have in X years? (December 3, 2026): what you have saved today and what you
 * add each month, grown at a yearly rate, through networth.projection. Starts from Net worth and
 * Later; every box is the person's to change.
 */
export function GrowMoney({
  today,
  plan,
  years,
  onYears,
  rate,
  onRate,
}: {
  today: string;
  plan: LaterPlan;
  years: number;
  onYears: (y: number) => void;
  rate: number;
  onRate: (bps: number) => void;
}) {
  const savedToday = useSavedToday(today);
  const [saved, setSaved] = useState<number | null>(null);
  const [monthly, setMonthly] = useState<number>(plan.monthly_cents);
  const start = saved ?? savedToday ?? 0;
  const [result, setResult] = useState<NetWorthProjection | null>(null);
  useEffect(() => {
    if (start === 0 && monthly === 0) {
      setResult(null);
      return;
    }
    let alive = true;
    void netWorthProjection(
      [
        {
          id: "saved",
          label: "Savings",
          value_cents: start,
          growth_bps: rate,
          monthly_cents: monthly,
        },
      ],
      [],
      0,
      years,
      today,
    )
      .then((r) => {
        if (alive) setResult(r);
      })
      .catch(() => {
        // Past what the engine can count (too_large): no answer rather than a wrong one.
        if (alive) setResult(null);
      });
    return () => {
      alive = false;
    };
  }, [start, monthly, rate, years, today]);

  const points = result?.points ?? [];
  const end = points[points.length - 1];
  const putIn = (y: number) => start + monthly * 12 * y;
  return (
    <>
      {end ? (
        <Answer
          label="Your money ahead"
          word="Up"
          headline={signedDollars(end.assets_cents)}
          line={`In ${years} ${years === 1 ? "year" : "years"}, by ${year(end)}.`}
          chart={
            <ProjectionChart
              x={points.map((p) => (p.year === 0 ? "Today" : year(p)))}
              series={[
                { label: "Your money", tone: "a", values: points.map((p) => p.assets_cents) },
                { label: "What you put in", tone: "b", values: points.map((p) => putIn(p.year)) },
              ]}
              summary={`Your money grows to ${formatCents(end.assets_cents)} by ${year(end)}.`}
            />
          }
          details={[
            `You put in ${formatCents(putIn(years))}.`,
            `Growth adds ${formatCents(end.assets_cents - putIn(years))}.`,
          ]}
        />
      ) : (
        <Card as="section" aria-label="Your money ahead">
          <Word>Start</Word>
          <p>Add what you have or add each month.</p>
        </Card>
      )}
      <Card as="section" aria-label="Your numbers: money ahead" className="wi-form">
        <h2 className="sk-card__title">Your numbers</h2>
        <div className="wi-set">
          <MoneyBox
            label="Saved today"
            cents={start}
            onChange={setSaved}
            help="From Net worth. Cash, savings and investments."
          />
          <MoneyBox label="Adding each month" cents={monthly} onChange={setMonthly} />
        </div>
        <RatePicker legend="Growth a year" bps={rate} onChange={onRate} />
        <YearsPicker years={years} onChange={onYears} />
      </Card>
    </>
  );
}

/**
 * What will my net worth be, year by year? (December 3, 2026): Net worth today; cash stays as it
 * is, investments and retirement grow at the rate with Later's monthly amount added, a home, a car
 * and the rest keep today's value; debts follow the payoff plan (the person's own extra and
 * order). Debts Net worth counts beyond the plan's stay as they are.
 */
export function NetWorthAhead({
  today,
  plan,
  years,
  onYears,
  rate,
  onRate,
  debts,
  extra,
  order,
}: {
  today: string;
  plan: LaterPlan;
  years: number;
  onYears: (y: number) => void;
  rate: number;
  onRate: (bps: number) => void;
  debts: DebtInput[];
  extra: number;
  order: PayoffOrder;
}) {
  const { db } = useDb();
  const { summary, loading } = useNetWorth(today);
  const ageSet = useLiveQuery(async () => Boolean(await db.settings.get("later.plan")), [db]);
  const [monthly, setMonthly] = useState<number>(plan.monthly_cents);
  const [result, setResult] = useState<NetWorthProjection | null>(null);
  const parts = summary ? reachOf(summary) : [];
  const part = (k: string) => Math.max(0, parts.find((p) => p.key === k)?.cents ?? 0);
  const cash = part("cash");
  const invested = part("investments") + part("retirement");
  const other = part("other");
  const inPlan = debts.reduce((n, d) => n + d.balance_cents, 0);
  const otherOwed = Math.max(0, (summary?.debts_cents ?? 0) - inPlan);
  const debtsKey = JSON.stringify(debts);
  // biome-ignore lint/correctness/useExhaustiveDependencies: debts are compared by value (debtsKey)
  useEffect(() => {
    if (!summary) return;
    let alive = true;
    const assets: ProjectedAsset[] = [
      { id: "cash", label: "Cash", value_cents: cash, growth_bps: 0 },
      {
        id: "invested",
        label: "Investments",
        value_cents: invested,
        growth_bps: rate,
        monthly_cents: monthly,
      },
      { id: "other", label: "Home, car and other", value_cents: other, growth_bps: 0 },
    ];
    void netWorthProjection(assets, debts, extra, years, today, order)
      .then((r) => {
        if (alive) setResult(r);
      })
      .catch(() => {
        // Past what the engine can count (too_large): no answer rather than a wrong one.
        if (alive) setResult(null);
      });
    return () => {
      alive = false;
    };
  }, [summary, cash, invested, other, rate, monthly, debtsKey, extra, years, today, order]);

  const retireYears = plan.retire_age - plan.age_now;
  const points = result?.points ?? [];
  const first = points[0];
  const end = points[points.length - 1];
  const owed = (p: { debt_cents: number | null }) =>
    p.debt_cents === null ? null : p.debt_cents + otherOwed;
  const net = (p: { net_cents: number | null }) =>
    p.net_cents === null ? null : p.net_cents - otherOwed;
  const endNet = end ? net(end) : null;
  const startNet = first ? net(first) : null;
  const empty = !loading && summary !== null && summary.assets_cents === 0 && inPlan === 0;

  let answer: ReactNode = null;
  if (empty) {
    answer = (
      <Card as="section" aria-label="Net worth ahead">
        <Word>Start</Word>
        <p>
          Add what you own on <Link to="/net-worth">Net worth</Link>.
        </p>
      </Card>
    );
  } else if (end && result) {
    const stalled = endNet === null;
    answer = (
      <Answer
        label="Net worth ahead"
        word={stalled ? "Stalled" : (endNet ?? 0) >= (startNet ?? 0) ? "Up" : "Down"}
        headline={stalled ? "No date" : signedDollars(endNet ?? 0)}
        line={
          stalled
            ? "Debts keep growing at these payments."
            : `Net worth in ${years} ${years === 1 ? "year" : "years"}, by ${year(end)}.`
        }
        chart={
          <ProjectionChart
            x={points.map((p) => (p.year === 0 ? "Today" : year(p)))}
            series={[
              { label: "Net worth", tone: "a", values: points.map(net) },
              { label: "What you own", tone: "b", values: points.map((p) => p.assets_cents) },
              { label: "What you owe", tone: "debt", values: points.map(owed), dashed: true },
            ]}
            summary={
              stalled
                ? "Debts keep growing. No end figure."
                : `Net worth by ${year(end)}: ${formatCents(endNet ?? 0)}.`
            }
          />
        }
        details={[
          `Today ${formatCents(startNet ?? 0)}.`,
          result.debt_free_month && inPlan > 0
            ? `Debt plan done by ${result.debt_free_month.slice(0, 4)}.`
            : "",
          otherOwed > 0 ? `${formatCents(otherOwed)} owed stays as it is.` : "",
        ].filter(Boolean)}
      />
    );
  }

  return (
    <>
      {answer}
      <Card as="section" aria-label="Your numbers: net worth ahead" className="wi-form">
        <h2 className="sk-card__title">Your numbers</h2>
        <p className="wi-field__help">
          From <Link to="/net-worth">Net worth</Link> and your debt plan.
        </p>
        <MoneyBox label="Adding to investments each month" cents={monthly} onChange={setMonthly} />
        <RatePicker legend="Investments grow a year" bps={rate} onChange={onRate} />
        <YearsPicker
          years={years}
          onChange={onYears}
          extra={
            ageSet && retireYears >= 1 && retireYears <= MAX_YEARS
              ? [retireYears, `At ${plan.retire_age}`]
              : null
          }
        />
      </Card>
    </>
  );
}
