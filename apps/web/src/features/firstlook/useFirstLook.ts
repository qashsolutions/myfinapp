import { useLiveQuery } from "dexie-react-hooks";
import { useEffect, useMemo, useState } from "react";
import { covers, useCoverageStart } from "../../data/coverage.ts";
import { useDb } from "../../data/DbProvider.tsx";
import {
  bankText,
  counted,
  type Entry,
  entriesBetween,
  ignoreClosed,
  type PaySettings,
} from "../../data/db.ts";
import {
  addMonths,
  EngineError,
  type MonthTotals,
  merchantKeys,
  monthBounds,
  monthInterest,
  periodTotals,
  type YearlyCost,
  yearlyCost,
} from "../../engine/bridge.ts";
import { compareText } from "../../lib/order.ts";
import { type LinkedCardView, useLinkedCards } from "../bills/useLinkedCards.ts";
import { useLookups } from "../entries/useEntries.ts";
import { useForecast } from "../forecast/useForecast.ts";
import {
  inConfirmAll,
  type Suggestion,
  useRecurringSuggestions,
} from "../forecast/useRecurring.ts";
import { useMoreThanUsual } from "../insights/useInsights.ts";
import { useSafeToSpend } from "../insights/useSafeToSpend.ts";
import { loadCheckRows } from "../money/check.ts";
import { toRuleEntry } from "../money/ruleEntries.ts";
import { useSubscriptions } from "../subscriptions/useSubscriptions.ts";

/** Pay frequencies Budget understands, for the paycheck the recurring rule found. */
export const PAY_FREQUENCY: Record<string, PaySettings["frequency"] | undefined> = {
  weekly: "weekly",
  biweekly: "biweekly",
  semimonthly: "semimonthly",
  monthly: "monthly",
};

export interface FoundView {
  /** Bills found and not confirmed yet, subscriptions left out. */
  bills: Suggestion[];
  /** Subscriptions found, not confirmed yet. */
  newSubs: Suggestion[];
  /** Monthly-or-longer bills, the ones Confirm all takes (invariant 52). */
  bulk: Suggestion[];
  /** The paycheck found, when Budget has no pay yet. */
  paycheck: Suggestion | null;
  /** Every subscription, found or confirmed: the yearly and monthly cost, highest first. */
  cost: YearlyCost | null;
  /** How many subscriptions in all, found and confirmed. */
  subscriptionCount: number;
}

export interface CardLook {
  view: LinkedCardView;
  /** One month's interest if the statement is carried (`credit.month_interest`); null unknown. */
  interestCents: number | null;
}

export type HeadsUp =
  | { kind: "transfer_ask"; label: string; key: string; cents: number; to: string }
  | { kind: "check"; label: string; count: number; to: string }
  | { kind: "price"; label: string; toCents: number; to: string }
  | { kind: "duplicate"; label: string; count: number; monthlyCents: number; to: string }
  | { kind: "usual"; categoryId: string; increaseCents: number; to: string }
  | { kind: "card_due"; label: string; days: number; to: string };

/**
 * Everything First look shows, from the hooks the other screens already use: the forecast and
 * safe to spend, the last 30 days through `cashflow.period_totals`, what the recurring rule
 * found plus the subscriptions already confirmed through `recurring.yearly_cost`, each linked
 * card with `credit.month_interest`, and the heads-up facts (at most 3, chosen by `pickHeadsUp`).
 * Every number comes from the engine.
 */
export function useFirstLook(today: string) {
  const { db } = useDb();
  const lookups = useLookups();
  const forecast = useForecast(today);
  const safe = useSafeToSpend(forecast, today);
  const suggestions = useRecurringSuggestions(today);
  const subscriptions = useSubscriptions(today);
  const cards = useLinkedCards(today);
  const usual = useMoreThanUsual(today);
  const pay = useLiveQuery(
    async () => (await db.settings.get("pay"))?.value as PaySettings | undefined,
    [db],
  );

  // The last whole month (owner, November 29, 2026: the last 30 days read as a contradiction of
  // Home's this month); shown only when the data covers it whole (invariant 51).
  const coverage = useCoverageStart();
  const [month, setMonth] = useState<{ start: string; end: string } | null>(null);
  useEffect(() => {
    let alive = true;
    void (async () => {
      const thisMonth = await monthBounds(today);
      const last = await monthBounds(await addMonths(thisMonth.start, -1));
      if (alive) setMonth(last);
    })().catch(ignoreClosed);
    return () => {
      alive = false;
    };
  }, [today]);
  const monthEntries = useLiveQuery(
    () => (month ? entriesBetween(db, month.start, month.end) : Promise.resolve(undefined)),
    [db, month],
  );
  // Check's rows for that month (owner decision, November 30, 2026), counted for Heads up.
  const checkCount = useLiveQuery(
    () =>
      monthEntries
        ? loadCheckRows(db, monthEntries).then((rows) => rows.length)
        : Promise.resolve(0),
    [db, monthEntries],
  );
  const [lastMonth, setLastMonth] = useState<{ start: string; totals: MonthTotals } | null>(null);
  useEffect(() => {
    if (!month || !monthEntries || !lookups || coverage === undefined) return;
    if (!covers(coverage, month.start)) {
      setLastMonth(null);
      return;
    }
    let alive = true;
    void periodTotals(
      month.start,
      month.end,
      counted(monthEntries).map((e) => toRuleEntry(e, lookups.categories)),
    )
      .then((t) => {
        if (alive) setLastMonth({ start: month.start, totals: t });
      })
      .catch((err) => {
        if (!(err instanceof EngineError)) ignoreClosed(err);
      });
    return () => {
      alive = false;
    };
  }, [month, monthEntries, lookups, coverage]);

  // Which suggested bills are subscriptions: their latest charge is in Subscriptions.
  const subPayees = useLiveQuery(async () => {
    const ids = new Set<string>();
    for (const s of suggestions ?? []) {
      if (s.kind !== "bill") continue;
      const latest = await db.entries.get(s.entry_ids[s.entry_ids.length - 1] ?? "");
      if (latest?.category_id === "cat-subscriptions") ids.add(s.payee);
    }
    return ids;
  }, [db, suggestions]);

  const [cost, setCost] = useState<YearlyCost | null>(null);
  const found = useMemo(() => {
    if (!suggestions || !subPayees) return null;
    const billsAll = suggestions.filter((s) => s.kind === "bill");
    const newSubs = billsAll.filter((s) => subPayees.has(s.payee));
    const bills = billsAll.filter((s) => !subPayees.has(s.payee));
    const paycheck = pay
      ? null
      : (suggestions
          .filter((s) => s.kind === "income" && PAY_FREQUENCY[s.interval])
          .sort((a, b) => b.expected_cents - a.expected_cents)[0] ?? null);
    return { bills, newSubs, bulk: billsAll.filter(inConfirmAll), paycheck };
  }, [suggestions, subPayees, pay]);

  useEffect(() => {
    if (!found || !subscriptions) return;
    let alive = true;
    const series = [
      ...found.newSubs.map((s) => ({
        id: `new:${s.payee}`,
        label: s.label,
        interval: s.interval,
        expected_cents: s.expected_cents,
      })),
      ...subscriptions.subscriptions.map((s) => ({
        id: s.series.id,
        label: s.series.label,
        interval: s.series.interval,
        expected_cents: s.series.expected_cents,
      })),
    ];
    void yearlyCost(series)
      .then((c) => {
        if (alive) setCost(c);
      })
      .catch((err) => {
        if (!(err instanceof EngineError)) ignoreClosed(err);
      });
    return () => {
      alive = false;
    };
  }, [found, subscriptions]);

  // The card to show: the soonest due date with something left to pay, else the first card.
  const [card, setCard] = useState<CardLook | null>(null);
  useEffect(() => {
    if (!cards || cards.length === 0) {
      setCard(null);
      return;
    }
    const owing = cards
      .filter((c) => c.plan && c.plan.remaining_cents > 0 && c.plan.days_left !== null)
      .sort((a, b) => (a.plan?.days_left ?? 0) - (b.plan?.days_left ?? 0));
    const view = owing[0] ?? cards[0];
    if (!view) return;
    let alive = true;
    void monthInterest(view.detail.statement_balance_cents, view.detail.apr_bps)
      .then((r) => {
        if (alive) setCard({ view, interestCents: r.interest_cents });
      })
      .catch((err) => {
        if (alive) setCard({ view, interestCents: null });
        if (!(err instanceof EngineError)) ignoreClosed(err);
      });
    return () => {
      alive = false;
    };
  }, [cards]);

  const foundView: FoundView | null =
    found && cost
      ? {
          ...found,
          cost,
          subscriptionCount: found.newSubs.length + (subscriptions?.subscriptions.length ?? 0),
        }
      : null;

  // Money out whose words say transfer, with no other side here (November 29, 2026): asked
  // once on Heads up. The latest such charge of the merchant moved the most.
  const askable = useLiveQuery(async () => {
    const rows = (await db.entries.filter((e) => e.direction === "out").toArray()).filter(
      (e) => e.transfer_hint && !e.is_transfer && !e.not_counted,
    );
    return rows;
  }, [db]);
  const [transferAsk, setTransferAsk] = useState<{
    key: string;
    label: string;
    cents: number;
  } | null>(null);
  useEffect(() => {
    if (!askable) return;
    let alive = true;
    void (async () => {
      const keys = await merchantKeys(askable.map(bankText));
      const total = new Map<string, { label: string; cents: number; latest: Entry }>();
      for (const e of askable) {
        const key = keys.get(bankText(e)) ?? e.clean_description;
        const now = total.get(key);
        if (!now) total.set(key, { label: e.merchant, cents: e.amount_cents, latest: e });
        else {
          now.cents += e.amount_cents;
          if (compareText(e.date, now.latest.date) > 0) now.latest = e;
        }
      }
      const top = [...total.entries()].sort(
        (a, b) => b[1].cents - a[1].cents || compareText(a[0], b[0]),
      )[0];
      if (alive)
        setTransferAsk(
          top ? { key: top[0], label: top[1].label, cents: top[1].latest.amount_cents } : null,
        );
    })().catch(ignoreClosed);
    return () => {
      alive = false;
    };
  }, [askable]);

  const headsUp = pickHeadsUp({
    transferAsk,
    checkCount: checkCount ?? 0,
    checkMonth: month?.start.slice(0, 7) ?? null,
    check: subscriptions?.check ?? null,
    flags: usual?.flagged ?? [],
    cards: cards ?? [],
    shown: card?.view.account.id ?? null,
  });

  return { forecast, safe, lastMonth, found: foundView, card, headsUp, cards };
}

/**
 * The heads-up rows (owner, November 29, 2026): at most 3, only facts that are true now, most
 * urgent first: another card due within a week, a price rise, two or more of a kind, then the
 * category furthest above usual. The card shown in its own card is never repeated here.
 */
export function pickHeadsUp(input: {
  transferAsk?: { key: string; label: string; cents: number } | null;
  checkCount?: number;
  checkMonth?: string | null;
  check: {
    items: Array<{ label: string; price_rise: { to_cents: number } | null }>;
    duplicates: Array<{ kind: string; count: number; monthly_total_cents: number }>;
  } | null;
  flags: Array<{ category_id: string; increase_cents: number }>;
  cards: LinkedCardView[];
  shown: string | null;
}): HeadsUp[] {
  const rows: HeadsUp[] = [];
  // First: it changes every number on the screen (a saver read as Over).
  if (input.transferAsk)
    rows.push({ kind: "transfer_ask", ...input.transferAsk, to: "/money?view=transactions" });
  // Then Check: the rows that change the month most, answered on Money in & out.
  if (input.checkCount && input.checkCount > 0)
    rows.push({
      kind: "check",
      label: `${input.checkCount} ${input.checkCount === 1 ? "row" : "rows"} to check`,
      count: input.checkCount,
      to: input.checkMonth ? `/money?month=${input.checkMonth}` : "/money",
    });
  for (const c of input.cards) {
    const days = c.plan?.days_left;
    if (c.account.id === input.shown || days === null || days === undefined) continue;
    if (days <= 7 && (c.plan?.remaining_cents ?? 0) > 0) {
      const label = c.account.last4 ? `Card ••${c.account.last4}` : c.account.label;
      rows.push({ kind: "card_due", label, days, to: "/bills?tab=debt" });
    }
  }
  for (const item of input.check?.items ?? []) {
    if (item.price_rise) {
      rows.push({
        kind: "price",
        label: item.label,
        toCents: item.price_rise.to_cents,
        to: "/subscriptions",
      });
    }
  }
  for (const d of input.check?.duplicates ?? []) {
    rows.push({
      kind: "duplicate",
      label: d.kind,
      count: d.count,
      monthlyCents: d.monthly_total_cents,
      to: "/subscriptions",
    });
  }
  const top = [...input.flags].sort((a, b) => b.increase_cents - a.increase_cents)[0];
  if (top) {
    rows.push({
      kind: "usual",
      categoryId: top.category_id,
      increaseCents: top.increase_cents,
      to: "/money",
    });
  }
  return rows.slice(0, 3);
}
