import insightsConfig from "@stackd/rules/insights";
import nextMoveConfig from "@stackd/rules/next_move";
import { useEffect, useState } from "react";
import { formatCents, formatDate } from "../../lib/format.ts";
import { cardName, usePlanDebts } from "../bills/debtPlan.ts";
import { useBudgetPace } from "../budget/pace.ts";
import { useCreditCards } from "../credit/useCreditCards.ts";
import { useEmergencySummary } from "../emergency/useEmergency.ts";
import { useLookups } from "../entries/useEntries.ts";
import { useRegularPrefs } from "../forecast/useRecurring.ts";
import { useHome } from "../home/useHome.ts";
import { useMoreThanUsual } from "../insights/useInsights.ts";
import { unsortedOf } from "../review/unsorted.ts";
import { useSubscriptions } from "../subscriptions/useSubscriptions.ts";
import type { YourMoneyView } from "./useYourMoney.ts";

const NEXT = nextMoveConfig as { thresholds: Record<string, number> };
const ORDER = (
  insightsConfig as {
    your_money: { watch_order: string[]; watch_max: number; well_max: number };
  }
).your_money;

/** One red flag: what's wrong in a few words, the number behind it, and one thing to do. */
export interface Flag {
  id: string;
  title: string;
  line: string;
  action: string;
  to: string;
  /** Navigation state for `to` (See entries carries what to match, never the address). */
  state?: unknown;
  /** A question after the line: an everyday category's "Anything here to trim?". */
  question?: string;
  /** A second button that opens "It's expected" for this category, with its label. */
  expect?: { categoryId: string; name: string; label: string };
}

/** Something going well, to balance the flags (never a scolding screen). */
interface Good {
  id: string;
  line: string;
}

const BUCKET_NAMES: Record<string, string> = { need: "Needs", want: "Wants", save: "Save" };

/**
 * Your money's Watch out and Going well (owner, December 6, 2026: "proactive guidance on where
 * are the red flags, what can a user do proactively"). Every flag is one an existing rule
 * already raises, with its own threshold; the config's `your_money.watch_order` ranks them and
 * at most `watch_max` show, each with one action. Education, not advice.
 */
export function useWatchOut(today: string, money: YourMoneyView) {
  const lookups = useLookups();
  const home = useHome(today);
  const pace = useBudgetPace(home.budget.summary, today);
  const cards = useCreditCards(today);
  const usual = useMoreThanUsual(today);
  const regular = useRegularPrefs();
  const subs = useSubscriptions(today);
  const plan = usePlanDebts();
  const emergencySaved = home.emergencyJar ? (home.savedByJar.get(home.emergencyJar.id) ?? 0) : 0;
  const emergency = useEmergencySummary(emergencySaved);
  const [unsorted, setUnsorted] = useState<{ count: number; share_bps: number } | null>(null);

  // The month's entries and totals, never `home.month` itself: that object is new on every
  // render, so depending on it set state on every render (found December 15, 2026, when Where
  // it went froze Chrome).
  const monthEntries = home.month.entries;
  const monthTotals = home.month.totals;
  useEffect(() => {
    if (!monthEntries || !monthTotals) return;
    let alive = true;
    void unsortedOf(monthEntries, monthTotals).then((u) => alive && setUnsorted(u));
    return () => {
      alive = false;
    };
  }, [monthEntries, monthTotals]);

  const name = (id: string | null) => (id && lookups?.categories.get(id)?.name) ?? "Uncategorized";
  const found: Record<string, Flag | null> = {};

  const p = home.forecast.projection;
  found.shortfall =
    p?.shortfall && p.first_short_date
      ? {
          id: "shortfall",
          title: "Short before payday",
          line: `About ${formatCents(p.short_by_cents)} under your cushion on ${formatDate(p.first_short_date)}.`,
          action: "See the next 30 days",
          to: "/forecast",
        }
      : null;

  const growing = (cards ?? []).find((c) => c.trend.trend === "growing");
  found.card_growing = growing
    ? {
        id: "card_growing",
        title: `${cardName(growing.account)} is growing`,
        line: "Spending beat payments two months running.",
        action: "See a payoff plan",
        to: "/bills?tab=debt",
      }
    : null;

  const overLine = pace ? [...pace.entries()].find(([, word]) => word === "Over") : undefined;
  found.budget_over = overLine
    ? {
        id: "budget_over",
        title: `${overLine[0].startsWith("bucket:") ? (BUCKET_NAMES[overLine[0].slice(7)] ?? "A line") : name(overLine[0])} is over plan`,
        line: "Spent past what you planned this month.",
        action: "Open Budget",
        to: "/budget",
      }
    : null;

  // Above usual (December 15, 2026): never "spend less". Everyday spending (the person's own
  // everyday categories, Bills → Adjust) asks whether there's anything to trim; anything else,
  // money to family say, can be marked expected. Both open this month's entries.
  const top = usual?.flagged[0];
  const everyday = top ? (regular?.categories.has(top.category_id) ?? false) : false;
  const monthStart = home.month.bounds?.start;
  found.above_usual = top
    ? {
        id: "above_usual",
        title: `${name(top.category_id)} is above usual`,
        line: `${formatCents(top.current_cents)} so far vs ${formatCents(top.usual_cents)} usual.`,
        question: everyday ? "Anything here to trim?" : undefined,
        action: "See entries",
        to: "/search/entries",
        state: {
          match: {
            words: [],
            cents: null,
            category: top.category_id,
            between: monthStart ? { start: monthStart, end: today } : undefined,
          },
          title: name(top.category_id),
        },
        expect: {
          categoryId: top.category_id,
          name: name(top.category_id),
          label: everyday ? "It's fine" : "It's expected",
        },
      }
    : null;

  const runway = emergency.summary?.runway_tenths ?? null;
  found.low_cushion =
    runway !== null && runway < (NEXT.thresholds.runway_min_tenths ?? 30)
      ? {
          id: "low_cushion",
          title: "Thin emergency cushion",
          line: `It covers ${(runway / 10).toFixed(1)} months of essentials.`,
          action: home.emergencyJar ? "Open the fund" : "Start the fund",
          to: "/emergency",
        }
      : null;

  const steep = (plan?.debts ?? []).filter(
    (d) => (d.apr_bps ?? 0) >= (NEXT.thresholds.high_apr_bps ?? 1500) && d.balance_cents > 0,
  );
  const worst = steep.sort((a, b) => (b.apr_bps ?? 0) - (a.apr_bps ?? 0))[0];
  found.high_apr = worst
    ? {
        id: "high_apr",
        title: `${worst.label} costs ${((worst.apr_bps ?? 0) / 100).toFixed(2)}%`,
        line: `${formatCents(worst.balance_cents)} at a high rate.`,
        action: "See a payoff plan",
        to: "/bills?tab=debt",
      }
    : null;

  const ask = subs?.check.items.find((i) => i.ask);
  found.subscription = ask
    ? {
        id: "subscription",
        title: ask.price_rise ? `${ask.label} went up` : `Still using ${ask.label}?`,
        line: ask.price_rise
          ? `${formatCents(ask.price_rise.from_cents)} to ${formatCents(ask.price_rise.to_cents)}.`
          : `${formatCents(ask.yearly_cents)} a year.`,
        action: "Check it",
        to: "/subscriptions",
      }
    : null;

  found.jar_behind = home.behindJar
    ? {
        id: "jar_behind",
        title: "A jar is behind",
        line: "Your top jar is behind its own pace.",
        action: "Open Jars",
        to: "/goals",
      }
    : null;

  found.unsorted =
    unsorted && unsorted.share_bps >= (NEXT.thresholds.unsorted_share_bps ?? 1000)
      ? {
          id: "unsorted",
          title: `${unsorted.count} entries to sort`,
          line: "Unsorted spending throws the numbers off.",
          action: "Sort them",
          to: "/review",
        }
      : null;

  const flags = ORDER.watch_order
    .map((id) => found[id] ?? null)
    .filter((f): f is Flag => f !== null)
    .slice(0, ORDER.watch_max);

  const good: Good[] = [];
  if ((money.changeSince ?? 0) > 0)
    good.push({
      id: "worth_up",
      line: `Worth ${formatCents(money.changeSince ?? 0)} more since you started.`,
    });
  if ((money.debtChangeSince ?? 0) < 0)
    good.push({
      id: "debt_down",
      line: `Debts down ${formatCents(-(money.debtChangeSince ?? 0))}.`,
    });
  const invested = usual?.savedMore[0];
  if (invested && invested.usual_cents > 0)
    good.push({
      id: "saved_more",
      line: `${name(invested.category_id)} up ${formatCents(invested.increase_cents)} on usual.`,
    });
  if (money.keptStreak >= 2)
    good.push({ id: "kept_streak", line: `Kept money ${money.keptStreak} months in a row.` });

  const ready =
    home.ready &&
    cards !== undefined &&
    subs !== undefined &&
    plan !== undefined &&
    regular !== undefined;
  return { ready, flags, good: good.slice(0, ORDER.well_max) };
}
