import "./insights.css";

import "../ranges/ranges.css";
import { Chip } from "@stackd/ui";
import { useEffect, useState } from "react";
import { Arranged } from "../../app/layout/Arranged.tsx";
import { ScreenHeader } from "../../app/layout/ScreenHeader.tsx";
import { ratioBps } from "../../engine/bridge.ts";
import { formatCents, formatDay, todayIso } from "../../lib/format.ts";
import { useSuggestedBudget } from "../budget/suggest.ts";
import { useBudget } from "../budget/useBudget.ts";
import { CreditHabitsInsight } from "../credit/CreditInsightCard.tsx";
import { useLookups } from "../entries/useEntries.ts";
import { FixedFlexibleInsight } from "../fixed/FixedFlexibleCard.tsx";
import { useForecast } from "../forecast/useForecast.ts";
import { useRecurringSeries } from "../forecast/useRecurring.ts";
import { useGoals } from "../goals/useGoals.ts";
import { LaterChart, shortMoney } from "../later/LaterChart.tsx";
import { laterStatus, useLaterProjection } from "../later/LaterScreen.tsx";
import { useLaterPlan } from "../later/useLaterPlan.ts";
import { keptOf, spentOf } from "../money/kept.ts";
import { useMonthTotals } from "../money/useMonthTotals.ts";
import { MonthReviewInsight } from "../monthreview/MonthReviewCards.tsx";
import { WorthBars } from "../networth/NetWorthScreen.tsx";
import { useNetWorth } from "../networth/useNetWorth.ts";
import { RangeBars } from "../ranges/RangeBars.tsx";
import { useRangeTotals } from "../ranges/useSeries.ts";
import { needsSorting } from "../review/review.ts";
import { nextQuestion, questionText } from "../subscriptions/SubscriptionCheckCard.tsx";
import { useSubscriptions } from "../subscriptions/useSubscriptions.ts";
import "../flow/flow.css";
import { AgeOfMoneyCard } from "../aging/AgeOfMoneyCard.tsx";
import { FlowChart } from "../flow/FlowChart.tsx";
import { useFlow } from "../flow/useFlow.ts";
import { OrdersInsight } from "../orders/OrdersInsight.tsx";
import { YearReviewInsight } from "../yearreview/YearReviewCards.tsx";
import { BalanceRunway, BucketBars, InOutBars, InsightCard, Ring } from "./InsightCard.tsx";
import { useSafeToSpend } from "./useSafeToSpend.ts";
import { useTopSpending } from "./useTopSpending.ts";

/**
/**
 * Insights (owner decision, October 18, 2026; replaces Learn's articles): one card per area, each
 * one word of value, a short line and a small picture (October 25, 2026); tapping opens the
 * detail. Every number comes from the same engine calls the detail screens use. The cards are in
 * the person's own order (`Arranged`).
 */
export const INSIGHT_CARDS = [
  ["money", "Money in & out", "This month in and out"],
  ["flow", "Money flow", "Where every dollar went"],
  ["sorted", "Auto-sorted spending", "How much is sorted"],
  ["spending", "Biggest & most often", "Top amounts and merchants"],
  ["fixed", "Fixed vs flexible", "Bills against the rest, and what you keep"],
  ["bills", "Bills & subscriptions", "What's coming up"],
  ["safe", "Safe to spend", "Room this pay period"],
  ["budget", "Budget & jars", "Your plan and jars"],
  ["worth", "Net worth", "Own minus owe"],
  ["later", "Later", "Savings by the age you choose"],
  ["credit", "Credit habits", "On-time payments and limit used"],
  ["whatif", "What if", "Move one thing, see what changes"],
  ["month_review", "Your month", "Last month, and one change to try"],
  ["year", "Your year", "This year so far, and one change"],
  ["age", "Age of money", "How long money waits before you spend it"],
  ["orders", "Store orders", "What your Amazon orders really bought"],
] as const;
type InsightId = (typeof INSIGHT_CARDS)[number][0];

export function InsightsHub() {
  const asOf = todayIso();
  const month = useMonthTotals(asOf);
  const forecast = useForecast(asOf);
  const safe = useSafeToSpend(forecast, asOf);
  const budget = useBudget(asOf, false);
  // Something to try under a card (invariant 133): the suggested budget's biggest trim, the
  // suggested budget itself, the next subscription question. Nothing new is worked out here.
  const suggested = useSuggestedBudget(month.bounds?.start ?? null);
  const lookups = useLookups();
  const subs = useSubscriptions(asOf);
  const subQuestion = subs ? nextQuestion(subs) : null;
  const trim = suggested?.result.trims[0] ?? null;
  const bills = useRecurringSeries("confirmed");
  const [laterPlan] = useLaterPlan();
  const later = useLaterProjection(laterPlan);
  const goals = useGoals();
  const worth = useNetWorth(asOf);
  // Home already says this month; this card shows the months behind it (October 23, 2026), once
  // there are at least two with entries.
  const year = useRangeTotals("Year", asOf);
  const sixMonths = year.series;
  // The average a month counts only months the data covers whole (invariant 51).
  const average = year.average;
  const trend = sixMonths && average && average.active_months >= 2 ? sixMonths : null;
  const avgNet = average?.avg_kept_cents ?? average?.avg_net_cents ?? 0;
  const often = useTopSpending("Month", asOf, 3).result;
  const topMerchant = often?.merchants[0];

  // Share of this month's entries sorted into a category (transfers aren't spending).
  const spending = (month.entries ?? []).filter((e) => !e.is_transfer && !e.not_counted);
  // The same test as the review queue the "to review" chip opens.
  const unsorted = spending.filter(needsSorting).length;
  const [sortedBps, setSortedBps] = useState<number | null>(null);
  useEffect(() => {
    let alive = true;
    if (spending.length === 0) {
      setSortedBps(null);
      return;
    }
    void ratioBps(spending.length - unsorted, spending.length).then((bps) => {
      if (alive) setSortedBps(bps);
    });
    return () => {
      alive = false;
    };
  }, [spending.length, unsorted]);

  const totals = month.totals;
  const flow = useFlow(totals, lookups?.categories);
  const upcomingBills = (bills ?? []).filter((s) => s.kind === "bill");
  const summary = budget.summary;
  const jars = (goals ?? []).filter((g) => g.kind === "save" && g.group_id === null);
  const reachedJars = jars.filter((g) => g.status === "reached").length;

  const card = (id: InsightId) => {
    switch (id) {
      case "flow":
        return flow ? (
          <InsightCard
            title="Money flow"
            to="/money"
            word={flow.word}
            line={flow.line}
            next={
              flow.acts[0] ? { lead: "Next", text: flow.acts[0].text, to: flow.acts[0].to } : null
            }
          >
            <FlowChart flow={flow.flow} compact />
          </InsightCard>
        ) : null;
      case "money":
        return (
          <InsightCard
            title="Money in & out"
            to="/money"
            next={
              trim && (trend ? avgNet < 0 : totals ? keptOf(totals) < 0 : false)
                ? {
                    lead: "Try",
                    text: `${lookups?.categories.get(trim.category_id)?.name ?? "One category"} −${formatCents(trim.cut_cents)} a month · ${formatCents(trim.yearly_cents)} a year`,
                    to: `/what-if?${new URLSearchParams({ lever: "spend", category: trim.category_id, amount: String(trim.cut_cents) }).toString()}`,
                  }
                : null
            }
            word={
              trend
                ? avgNet < 0
                  ? "Over"
                  : "Kept"
                : totals
                  ? keptOf(totals) < 0
                    ? "Over"
                    : "Kept"
                  : "Start"
            }
            line={
              trend ? (
                <span className={avgNet < 0 ? "insight-neg" : undefined}>
                  About {formatCents(Math.abs(avgNet))} a month {avgNet < 0 ? "over" : "kept"}
                </span>
              ) : totals ? (
                <span className={keptOf(totals) < 0 ? "insight-neg" : undefined}>
                  {formatCents(keptOf(totals))} kept
                </span>
              ) : (
                "Nothing yet this month"
              )
            }
          >
            {trend ? (
              <>
                <span className="range-key" aria-hidden="true">
                  <span>In</span>
                  <span>Out</span>
                </span>
                <RangeBars steps={trend.steps} kind="month" />
              </>
            ) : totals ? (
              <>
                <InOutBars inCents={totals.in_cents} outCents={totals.out_cents} />
                <span className="inout__legend">
                  <span>In {formatCents(totals.in_cents)}</span>
                  <span>Out {formatCents(totals.out_cents)}</span>
                </span>
              </>
            ) : null}
          </InsightCard>
        );
      case "sorted":
        return (
          <InsightCard
            title="Auto-sorted spending"
            to={unsorted > 0 ? "/review" : "/money"}
            word={sortedBps === null ? "Start" : unsorted > 0 ? "Review" : "Sorted"}
            line={
              sortedBps === null
                ? "Ready when you add spending"
                : `${Math.round(sortedBps / 100)}% sorted`
            }
            tag={unsorted > 0 ? <Chip tone="pending">{unsorted} to review</Chip> : null}
          >
            {sortedBps !== null ? <Ring pct={sortedBps / 100} /> : null}
          </InsightCard>
        );
      case "spending":
        return (
          <InsightCard
            title="Biggest & most often"
            to="/insights/spending"
            word={topMerchant ? "Top" : "None"}
            line={
              topMerchant
                ? `${topMerchant.name}, ${topMerchant.count} ${topMerchant.count === 1 ? "time" : "times"}`
                : "Nothing out yet this month"
            }
          >
            {often && often.merchants.length > 0 ? (
              <ul className="top-merchants" aria-hidden="true">
                {often.merchants.map((m) => (
                  <li key={m.key}>
                    <strong>{m.name}</strong>
                    <span>
                      {m.count}× · {formatCents(m.total_cents)}
                    </span>
                  </li>
                ))}
              </ul>
            ) : null}
          </InsightCard>
        );
      case "bills":
        return (
          <InsightCard
            title="Bills & subscriptions"
            to="/bills"
            next={
              subQuestion
                ? { lead: "Check", text: questionText(subQuestion), to: "/subscriptions" }
                : null
            }
            word={upcomingBills.length > 0 ? "Upcoming" : "None"}
            line={
              upcomingBills.length === 0
                ? "No bills tracked yet"
                : `${upcomingBills.length} regular ${upcomingBills.length === 1 ? "bill" : "bills"}`
            }
          >
            {upcomingBills.length > 0 ? (
              <ul className="bill-chips" aria-hidden="true">
                {upcomingBills.slice(0, 3).map((b) => (
                  <li key={b.id} className="bill-chips__item">
                    <span className="bill-chips__date">{formatDay(b.next_date)}</span>
                    <span className="bill-chips__name">{b.label}</span>
                  </li>
                ))}
              </ul>
            ) : null}
          </InsightCard>
        );
      case "safe":
        return (
          <InsightCard
            title="Safe to spend"
            to="/forecast"
            word={
              forecast.needsBalance
                ? "Start"
                : !safe
                  ? "Soon"
                  : safe.safe_cents > 0
                    ? "Room"
                    : "Tight"
            }
            line={
              forecast.needsBalance
                ? "Add your balance"
                : !safe
                  ? "Working it out"
                  : safe.safe_cents > 0
                    ? `${formatCents(safe.per_day_cents)} a day${safe.payday ? ` until ${formatDay(safe.payday)}` : ""}`
                    : safe.window === "pay_period"
                      ? "Nothing spare this pay period"
                      : safe.window === "payday"
                        ? "Nothing spare before payday"
                        : `Nothing spare in the next ${safe.days} days`
            }
            tag={forecast.projection?.shortfall ? <Chip tone="warning">Dips low</Chip> : null}
          >
            {forecast.projection && safe ? (
              <BalanceRunway
                days={forecast.projection.days.filter(
                  (d) => d.date >= asOf && d.date <= safe.until,
                )}
                cushionCents={forecast.bufferCents}
                endLabel={safe.payday ? `Payday ${formatDay(safe.payday)}` : formatDay(safe.until)}
              />
            ) : null}
          </InsightCard>
        );
      case "budget":
        return (
          <InsightCard
            title="Budget & jars"
            to="/budget"
            next={
              !summary && suggested
                ? { lead: "Try", text: "a budget from your own months", to: "/budget" }
                : null
            }
            word={
              !summary
                ? "Start"
                : summary.total_spent_cents > summary.take_home_cents ||
                    summary.buckets.some((b) => b.spent_cents > b.planned_cents)
                  ? "Over"
                  : "Steady"
            }
            line={
              !summary
                ? "Set your budget"
                : summary.left_to_assign_cents !== null && summary.left_to_assign_cents !== 0
                  ? `${formatCents(summary.left_to_assign_cents)} to assign`
                  : `${formatCents(summary.total_spent_cents)} of ${formatCents(summary.take_home_cents)}`
            }
            tag={
              jars.length > 0 ? (
                <Chip tone="neutral">
                  {jars.length} {jars.length === 1 ? "jar" : "jars"}
                  {reachedJars > 0 ? ` · ${reachedJars} reached` : ""}
                </Chip>
              ) : null
            }
          >
            {summary && summary.method !== "zero_based" ? (
              <BucketBars buckets={summary.buckets} />
            ) : null}
          </InsightCard>
        );
      case "worth":
        return (
          <InsightCard
            title="Net worth"
            to="/net-worth"
            word={
              !worth.summary || !worth.rows.some((r) => r.included && r.valueCents !== null)
                ? "Start"
                : (worth.summary.change_cents ?? 0) > 0
                  ? "Up"
                  : (worth.summary.change_cents ?? 0) < 0
                    ? "Down"
                    : "Steady"
            }
            line={
              worth.summary && worth.rows.some((r) => r.included && r.valueCents !== null)
                ? `${formatCents(worth.summary.net_cents)}${worth.summary.change_cents ? `, ${worth.summary.change_cents > 0 ? "up" : "down"} ${formatCents(Math.abs(worth.summary.change_cents))} since last month` : ""}`
                : "See what you own minus what you owe"
            }
          >
            {worth.summary && (worth.summary.assets_cents > 0 || worth.summary.debts_cents > 0) ? (
              <WorthBars assets={worth.summary.assets_cents} debts={worth.summary.debts_cents} />
            ) : null}
          </InsightCard>
        );
      case "fixed":
        return <FixedFlexibleInsight today={asOf} />;
      case "later":
        return (
          <InsightCard
            title="Later"
            to="/insights/later"
            word={later && laterPlan ? laterStatus(laterPlan, later).word : "Start"}
            line={
              later && laterPlan
                ? `${shortMoney(later.at_retirement_cents[later.middle_index] ?? 0)} at ${laterPlan.retire_age}`
                : "Your savings later"
            }
          >
            {later ? <LaterChart p={later} /> : null}
          </InsightCard>
        );
      case "credit":
        // Only once there is a credit card account (October 28, 2026).
        return <CreditHabitsInsight asOf={asOf} title="Credit habits" />;
      case "month_review":
        return <MonthReviewInsight today={asOf} />;
      case "year":
        return <YearReviewInsight today={asOf} />;
      case "age":
        return <AgeOfMoneyCard today={asOf} />;
      case "orders":
        return <OrdersInsight />;
      case "whatif":
        return (
          <InsightCard
            title="What if"
            to="/what-if"
            word="Try"
            line="More on a loan, less on one thing"
          />
        );
    }
  };

  return (
    <>
      <ScreenHeader title="Insights" actions={null} />
      <div className="insight-grid">
        <Arranged screen="insights" name="Insights" cards={INSIGHT_CARDS} render={card} />
      </div>
    </>
  );
}
