import { OwedHomeCard } from "../splits/OwedHomeCard.tsx";
import "./home.css";
import { ENTRIES_PATH } from "../entries/paths.ts";
import "../forecast/forecast.css";

import { Button, Card, Illustration, List, ProgressBar } from "@stackd/ui";
import { type ReactNode, useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { isShort } from "../../app/layout/cardLayout.ts";
import { ScreenHeader } from "../../app/layout/ScreenHeader.tsx";
import { ShortCard } from "../../app/layout/ShortCard.tsx";
import { Word } from "../../app/layout/Word.tsx";
import type { NextMove, PaycheckRow } from "../../engine/bridge.ts";
import { APP_NAME } from "../../lib/brand.ts";
import { formatCents, formatDay, todayIso } from "../../lib/format.ts";
import { nudgeCopy } from "../../moments/catalog.ts";
import { publishWidgetSummary } from "../../native/widget.ts";
import { useSession } from "../auth/useSession.tsx";
import { TrialCard } from "../billing/TrialCard.tsx";
import { CreditHabitsInsight } from "../credit/CreditInsightCard.tsx";
import { EntryRow } from "../entries/EntryList.tsx";
import { useLookups, useRecentEntries } from "../entries/useEntries.ts";
import { FlowCard } from "../flow/FlowCard.tsx";
import { shortfallLine } from "../forecast/ForecastScreen.tsx";
import { FourAdjust, FourBars } from "../four/FourParts.tsx";
import { useFourParts } from "../four/useFourParts.ts";
import { CheckinHomeCard } from "../goals/CheckinCards.tsx";
import { InboxHomeCard } from "../inbox/InboxHomeCard.tsx";
import { BalanceRunway } from "../insights/InsightCard.tsx";
import { useSafeToSpend } from "../insights/useSafeToSpend.ts";
import { keptOf, spentOf } from "../money/kept.ts";
import { SavedLine } from "../money/SavedLine.tsx";
import { useMonthTotals } from "../money/useMonthTotals.ts";
import { MonthReviewHomeCard } from "../monthreview/MonthReviewCards.tsx";
import { useSetup } from "../onboarding/useSetup.ts";
import { WhyFirst } from "../onboarding/WhyFirst.tsx";
import { firstThese, usePicked } from "../onboarding/why.ts";
import { PaycheckHomeCard } from "../paycheck/PaycheckHomeCard.tsx";
import { PayAskStrip } from "../period/PayAskStrip.tsx";
import { PeriodFoot, periodTitle } from "../period/PeriodFoot.tsx";
import { PeriodSheet } from "../period/PeriodSheet.tsx";
import { usePayAsk } from "../period/payAsk.ts";
import { homeCardSource, type SourceFacts } from "../period/sources.ts";
import { usePeriod } from "../period/usePeriod.ts";
import { PrioritiesCard } from "../priorities/PrioritiesCard.tsx";
import { StorageCard } from "../pwa/StorageCard.tsx";
import { RefundsCard } from "../refunds/RefundsCard.tsx";
import { RestoreOffer } from "../security/RestoreOffer.tsx";
import { StreakHomeCard } from "../streaks/StreakHomeCard.tsx";
import { SubCheckHomeCard } from "../subscriptions/SubscriptionCheckCard.tsx";
import { WatchHomeCard } from "../watch/WatchCards.tsx";
import { WorthHomeCard } from "../yourmoney/WorthHomeCard.tsx";
import { CoveredCard } from "./CoveredCard.tsx";
import { CustomizeHome } from "./CustomizeHome.tsx";
import { DebtFreeCard } from "./DebtFreeCard.tsx";
import { FoundCard } from "./FoundCard.tsx";
import { GlanceCard } from "./GlanceCard.tsx";
import { BudgetHomeCard, ChallengeHomeCard } from "./HomeCards.tsx";
import { BucketKey, CategoryBars, HeroBars } from "./HomeVisuals.tsx";
import { GROUP_OF, HOME_GROUPS, type HomeGroupId, readOpen, writeOpen } from "./homeGroups.ts";
import { HOME_CARDS, type HomeCardId, useHomeLayout } from "./homeLayout.ts";
import { useHome } from "./useHome.ts";

const CARD_INFO = new Map(HOME_CARDS.map(([id, title, line]) => [id, { title, line }]));

/**
 * Card copy for each next move. The rule returns an id and numbers; the words live in the one
 * catalog of messages (moments.yaml `nudges`), and this only formats the numbers into it.
 */
function moveCopy(move: NextMove): { title: string; detail: string; to: string; cta: string } {
  const p = move.params;
  const days = Number(p.days);
  const months = Number(p.months_sooner);
  const copy = nudgeCopy(move.id, {
    category: String(p.category),
    months: `${months} ${months === 1 ? "month" : "months"}`,
    interest: formatCents(Number(p.interest_saved_cents)),
    amount: formatCents(Number(p.amount_cents)),
    remaining: formatCents(Number(p.remaining_cents)),
    apr: `${(Number(p.apr_bps) / 100).toFixed(2)}%`,
    label: String(p.label),
    date: p.date ? formatDay(String(p.date)) : "",
    when: days === 0 ? "due today" : `in ${days} ${days === 1 ? "day" : "days"}`,
    title: String(p.title),
    behind: formatCents(Number(p.behind_cents)),
    per_period: formatCents(Number(p.per_period_cents)),
    id: String(p.id),
    runway: (Number(p.runway_tenths) / 10).toFixed(1),
    rows: `${Number(p.count)} ${Number(p.count) === 1 ? "row" : "rows"}`,
    share: `${Math.round(Number(p.share_bps) / 100)}%`,
  });
  // Try it opens What if with the amount filled in.
  return move.id === "debt_move"
    ? {
        ...copy,
        to: `/what-if?${new URLSearchParams({ lever: "debts", amount: String(p.amount_cents) }).toString()}`,
      }
    : copy;
}

/**
 * Home (chunk 1.8): Got · Spent · Kept with the verdict and the in / out bars, Set aside this month,
 * the next move (shortfall first), then the Budget, Jars, Next 30 days and Challenge tiles and
 * recent entries. Tiles become a list in Simple layout.
 */
const NO_PAY: PaycheckRow[] = [];

export function HomeScreen() {
  const navigate = useNavigate();
  const today = todayIso();
  const recent = useRecentEntries(4);
  const lookups = useLookups();
  const home = useHome(today);
  const layout = useHomeLayout();
  const [params] = useSearchParams();
  // "Arrange your Home" in Make Qash yours opens the editor straight away.
  const [customizing, setCustomizing] = useState(params.get("customize") === "1");
  // Your period (December 14, 2026): This month follows the person's own stretch, pay to pay by
  // default once a payday is known; every other card keeps the calendar month.
  const period = usePeriod(today);
  // A month with paydays is its whole pay periods (invariant 147), so it has its own dates too.
  const span = period && (period.span.kind !== "month" || period.span.periods) ? period.span : null;
  const periodMonth = useMonthTotals(today, span);
  const periodShown = span ? periodMonth : home.month;
  const [datesOpen, setDatesOpen] = useState(false);
  const picked = usePicked();
  const payAsk = usePayAsk(period?.span ?? null, period?.payRows ?? []);
  const [open, setOpen] = useState<HomeGroupId[]>(() => {
    const saved = readOpen();
    return params.get("focus") === "priorities" && !saved.includes("goals")
      ? [...saved, "goals"]
      : saved;
  });
  const totals = periodShown.totals;
  const four = useFourParts(
    periodShown,
    today,
    period?.payRows ?? NO_PAY,
    period?.span.periods ?? null,
  );
  const hasMoney = Boolean(totals && totals.count > 0);
  const projection = home.forecast.projection;
  const safe = useSafeToSpend(home.forecast, todayIso());
  const aside = home.setAside;
  const { info } = useSession();
  const monthHasEntries = (periodShown.entries ?? []).length > 0;
  // Still adding up: never "Nothing yet" to someone whose bank is linked (R5-2, November 29, 2026).
  const monthLoading =
    !periodShown.tooLarge &&
    (period === undefined || periodShown.entries === undefined || (monthHasEntries && !totals));
  // Set aside only means something once there's a target or a jar to put money in.
  const showSetAside = Boolean(aside && (aside.target_cents !== null || home.jars.length > 0));
  // "Make Qash yours" (October 20, 2026): the same steps as /setup, the next three periodShown here.
  const setupState = useSetup();
  const now = new Date();
  // The home-screen widget (chunk 2.3): the same strings as the hero; a no-op in a browser.
  useEffect(() => {
    if (!totals || totals.count === 0) return;
    void publishWidgetSummary({
      month: new Date().toLocaleDateString("en-US", { month: "long" }),
      got: formatCents(totals.in_cents),
      spent: formatCents(spentOf(totals)),
      kept: formatCents(keptOf(totals)),
    });
  }, [totals]);
  const hour = now.getHours();
  const firstName = (info?.user?.display_name ?? "").trim().split(" ")[0];
  const greeting = `${hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening"}${firstName ? `, ${firstName}` : ""}`;
  const dateLine = now.toLocaleDateString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
  });

  // Each card by id; Home draws them in the person's order (owner decision, October 19, 2026).
  const cards: Record<Exclude<HomeCardId, "recent">, ReactNode> = {
    priorities: <PrioritiesCard today={today} />,
    worth: <WorthHomeCard />,
    paycheck: <PaycheckHomeCard />,
    glance: <GlanceCard forecast={home.forecast} />,
    kept: (
      <div className="home-answer">
        <Link to="/where" className="card-link" aria-label="Kept this month, see where it went">
          <Card tone="accent" as="section" aria-labelledby="home-kept">
            <p className="sk-card__eyebrow" id="home-kept">
              {periodTitle(period?.span.kind)}
            </p>
            {hasMoney && totals ? (
              <>
                <Word className="home__hero-word">{keptOf(totals) < 0 ? "Over" : "Kept"}</Word>
                <p className="home__hero-number">
                  {keptOf(totals) < 0
                    ? `${formatCents(-keptOf(totals))} over`
                    : `${formatCents(keptOf(totals))} kept`}
                </p>
                {/* What the word means, in six words (owner, December 14, 2026). */}
                <p className="home__verdict" role="status">
                  {keptOf(totals) < 0
                    ? "You spent more than you earned"
                    : totals.in_cents === 0
                      ? "Nothing in yet"
                      : "You spent less than you earned"}
                </p>
                <SavedLine totals={totals} className="home__saved" />
                {/* Side by side from 900px, so a wide screen reads both at once. */}
                <div className="home-answer__panels">
                  <HeroBars inCents={totals.in_cents} outCents={spentOf(totals)} />
                  {four ? <FourBars view={four} /> : null}
                </div>
                {/* Read aloud as the screen shows it: Over, never "Kept minus" (R5-3). */}
                <p className="home__numbers sr-only">
                  Got {formatCents(totals.in_cents)} · Spent {formatCents(spentOf(totals))} ·{" "}
                  {keptOf(totals) < 0
                    ? `Over ${formatCents(-keptOf(totals))}`
                    : `Kept ${formatCents(keptOf(totals))}`}
                </p>
              </>
            ) : periodShown.tooLarge ? (
              <p className="home__verdict" role="status">
                These amounts are too large to add up.
              </p>
            ) : monthLoading ? (
              <p className="home__verdict" role="status">
                Adding up your month…
              </p>
            ) : monthHasEntries ? (
              <>
                <p className="home__hero-number">Only transfers so far</p>
                <p className="home__verdict">Moves between your accounts aren't spending</p>
              </>
            ) : (
              <>
                <Word className="home__hero-word">Start</Word>
                <p className="sk-card__hero sk-card__hero--empty">Nothing yet</p>
                <p>Add an entry or statement. This fills in.</p>
              </>
            )}
            {period && !monthLoading ? (
              <PeriodFoot
                span={period.span}
                today={today}
                entries={periodShown.entries}
                accounts={lookups?.accounts}
                movedPay={payAsk?.moved.map((e) => e.date) ?? []}
              />
            ) : null}
          </Card>
        </Link>
        <div className="home__kept-actions">
          {period ? (
            <Button variant="ghost" size="sm" onClick={() => setDatesOpen(true)}>
              Change dates
            </Button>
          ) : null}
          {four ? <FourAdjust targets={four.targets} /> : null}
        </div>
        {period && payAsk ? <PayAskStrip pay={payAsk} span={period.span} /> : null}
        {datesOpen && period ? (
          <PeriodSheet period={period} onClose={() => setDatesOpen(false)} />
        ) : null}
      </div>
    ),
    flow: hasMoney ? <FlowCard totals={totals} categories={lookups?.categories} /> : null,
    covered: <CoveredCard forecast={home.forecast} today={today} />,
    found: <FoundCard asOf={today} />,
    sub_check: <SubCheckHomeCard today={today} />,
    watch: <WatchHomeCard today={today} />,
    inbox: <InboxHomeCard />,
    refunds: <RefundsCard today={today} home />,
    owed: <OwedHomeCard />,
    month_review: <MonthReviewHomeCard today={today} />,
    checkin: <CheckinHomeCard today={today} />,
    where:
      hasMoney && totals?.by_category.some((c) => c.out_cents > 0) ? (
        <Link to="/money" className="card-link" aria-label="Where it went, open Money in & out">
          <Card as="section" aria-labelledby="home-where">
            <h2 className="sk-card__title" id="home-where">
              Where it went
            </h2>
            <Word>Spent</Word>
            <p className="sk-card__eyebrow">{spentLine(totals, lookups?.categories)}</p>
            <CategoryBars byCategory={totals.by_category} categories={lookups?.categories} />
            <BucketKey />
          </Card>
        </Link>
      ) : null,
    aside: showSetAside ? (
      <Link to="/goals" className="card-link" aria-label="Set aside this month, open Goals">
        <Card as="section" aria-labelledby="home-aside">
          <h2 className="sk-card__title" id="home-aside">
            Set aside this month
          </h2>
          {/* A word of progress only once something is set aside (owner, November 17, 2026). */}
          <Word>{aside && aside.set_aside_cents > 0 ? "Saved" : "Not yet"}</Word>
          <p className="sk-card__eyebrow">
            {!aside
              ? "Working it out…"
              : aside.target_cents === null
                ? `${formatCents(aside.set_aside_cents)} so far · set your pay in Budget for a target`
                : aside.paydays_so_far > 0
                  ? `${formatCents(aside.set_aside_cents)} of ${formatCents(aside.target_cents)} · ${aside.paydays_set_aside} of ${aside.paydays_so_far} ${aside.paydays_so_far === 1 ? "payday" : "paydays"} so far`
                  : `${formatCents(aside.set_aside_cents)} of ${formatCents(aside.target_cents)} · jar deposits count here`}
          </p>
          {aside?.target_cents !== null && aside?.target_cents !== undefined ? (
            <ProgressBar
              fraction={Math.min(1, (aside.progress_bps ?? 0) / 10000)}
              label="Set aside toward this month's save target"
              valueText={`${Math.round((aside.progress_bps ?? 0) / 100)}% of ${formatCents(aside.target_cents)}`}
            />
          ) : null}
        </Card>
      </Link>
    ) : null,
    move: projection?.shortfall ? (
      <Link
        to="/forecast"
        className="card-link"
        aria-label="Shortfall warning, open the next 30 days"
      >
        <Card as="section" className="forecast__warn" aria-labelledby="home-move">
          <Word>Short</Word>
          <h2 className="sk-card__title" id="home-move">
            {shortfallLine(projection)}
          </h2>
          <p>An estimate from your own history. See what's coming and what would cover it.</p>
        </Card>
      </Link>
    ) : home.move ? (
      <Card as="section" aria-labelledby="home-move" className="home__move">
        <Word>Next</Word>
        <h2 className="home__move-title" id="home-move">
          {moveCopy(home.move).title}
        </h2>
        <p>{moveCopy(home.move).detail}</p>
        <Button
          block
          onClick={async () => {
            const copy = moveCopy(home.move as NextMove);
            if (home.move?.id === "payday_set_aside") {
              const logged = await home.logSetAside();
              if (!logged) navigate("/goals/new");
              return;
            }
            navigate(copy.to);
          }}
        >
          {moveCopy(home.move).cta}
        </Button>
      </Card>
    ) : null,
    next30: (
      <Link to="/forecast" className="card-link" aria-label="Open the next 30 days">
        <Card as="section" aria-labelledby="home-forecast">
          <h2 className="sk-card__title" id="home-forecast">
            Next 30 days
          </h2>
          <Word>
            {home.forecast.needsBalance
              ? "Start"
              : home.forecast.payUnknown
                ? "Pay?"
                : projection?.shortfall
                  ? "Short"
                  : projection
                    ? "Covered"
                    : "Soon"}
          </Word>
          {safe && !projection?.shortfall && !home.forecast.payUnknown ? (
            <>
              <p className="home__big">
                {formatCents(safe.per_day_cents)}
                <span className="home__big-unit"> a day to spend</span>
              </p>
              <p className="sk-card__eyebrow">
                {safe.window === "pay_period" && safe.payday
                  ? `Through next pay period, to ${formatDay(safe.payday)}, after bills`
                  : safe.window === "payday" && safe.payday
                    ? `Until payday, ${formatDay(safe.payday)}, after bills`
                    : "After the bills coming up"}
              </p>
            </>
          ) : null}
          {projection && !home.forecast.needsBalance && !home.forecast.payUnknown ? (
            <BalanceRunway
              days={projection.days.filter((d) => d.date >= today)}
              cushionCents={home.forecast.bufferCents}
              endLabel={formatDay(projection.days[projection.days.length - 1]?.date ?? today)}
            />
          ) : null}
          <p className="sk-card__eyebrow">
            {home.forecast.loading
              ? "Working it out…"
              : home.forecast.needsBalance
                ? "Add your balance to see 30 days ahead"
                : home.forecast.payUnknown
                  ? "Add your pay to look ahead"
                  : projection?.shortfall
                    ? shortfallLine(projection)
                    : projection
                      ? `Lowest ${formatCents(projection.lowest_cents)} ${projection.lowest_date === today ? "today" : `around ${formatDay(projection.lowest_date)}`} · no shortfall expected`
                      : ""}
            {home.forecast.upcoming && home.forecast.upcoming.items.length > 0
              ? ` · ${home.forecast.upcoming.items.length} upcoming`
              : ""}
          </p>
        </Card>
      </Link>
    ),
    setup:
      setupState && !setupState.dismissed && setupState.left > 0 ? (
        <Card as="section" aria-labelledby="home-setup" className="setup">
          <h2 className="sk-card__title" id="home-setup">
            Make {APP_NAME} yours · {setupState.steps.length - setupState.left} of{" "}
            {setupState.steps.length}
          </h2>
          {/* "Start" read wrong with 4 of 6 done (November 29, 2026). */}
          <Word>
            {setupState.left === setupState.steps.length
              ? "Start"
              : setupState.left <= 2
                ? "Almost"
                : "Next"}
          </Word>
          <span className="setup__dots" aria-hidden="true">
            {setupState.steps.map((st) => (
              <span key={st.id} className={`setup__dot${st.done ? " setup__dot--done" : ""}`} />
            ))}
          </span>
          <List aria-label="Still to set up">
            {setupState.steps
              .filter((st) => !st.done)
              .slice(0, 3)
              .map((item) => (
                <li className="sk-list__item" key={item.id}>
                  <Link className="sk-row sk-row--interactive setup__row" to={item.to}>
                    <span className="sk-row__text">
                      <span className="sk-row__label">{item.title}</span>
                      <span className="sk-row__sublabel">{item.line}</span>
                    </span>
                  </Link>
                </li>
              ))}
          </List>
          <Link to="/setup" className="setup__all">
            See all, or say you're done
          </Link>
        </Card>
      ) : null,
    debt_free: <DebtFreeCard today={today} />,
    // What drives a score, never a score (owner, November 30, 2026); hidden with no card.
    credit: <CreditHabitsInsight asOf={today} title="What lenders look at" />,
    streak: <StreakHomeCard today={today} />,
    budget: home.budget.budget ? (
      <BudgetHomeCard budget={home.budget.budget} summary={home.budget.summary} today={today} />
    ) : null,
    challenge: home.challenge ? <ChallengeHomeCard group={home.challenge} today={today} /> : null,
  };
  // Make Qash yours and search open What matters to you here (`?focus=priorities`): periodShown for
  // this visit even when switched off, in its saved place.
  const focusPriorities = params.get("focus") === "priorities";
  const hidden = new Set(layout.hidden.filter((id) => !(focusPriorities && id === "priorities")));
  const shown = layout.order.filter(
    (id): id is Exclude<HomeCardId, "recent"> => id !== "recent" && !hidden.has(id),
  );
  // A low-balance warning is never hidden: with Next move off it still leads.
  if (projection?.shortfall && hidden.has("move")) shown.unshift("move");
  // One recommendation at the top (owner, December 2, 2026; invariant 131): the next move sits
  // right under the first card wherever it was arranged; hiding it still hides it.
  else if (shown.includes("move")) {
    shown.splice(shown.indexOf("move"), 1);
    // Your money leads (December 6, 2026): the move still comes right after the money itself,
    // so under This month when both lead.
    // What matters to you at the top keeps the move under the money, not between the two.
    const lead = shown[0] === "priorities" ? 1 : 0;
    const under = lead + (shown[lead] === "worth" && shown[lead + 1] === "kept" ? 2 : 1);
    shown.splice(Math.min(under, shown.length), 0, "move");
  }
  const visible = layout.ready ? shown.filter((id) => cards[id]) : [];
  const recentShown = layout.ready && !hidden.has("recent");
  // One focus (owner, December 14, 2026): the answer, the next move under it, then parents.
  const moveShown = visible.includes("move");
  const groups = HOME_GROUPS.map((g) => ({
    ...g,
    ids: layout.order.filter(
      (id) => GROUP_OF.get(id) === g.id && (id === "recent" ? recentShown : visible.includes(id)),
    ),
  })).filter((g) => g.ids.length > 0);
  // What brings you to Qash puts its parents first in the row (December 14, 2026).
  const groupsInOrder = firstThese(
    groups.map((g) => g.id),
    (picked ?? []).flatMap((r) => r.home),
  ).flatMap((id) => groups.filter((g) => g.id === id));
  const sourceFacts: SourceFacts = {
    today,
    month: home.month.bounds,
    monthEntries: home.month.entries,
    recent,
    accounts: lookups?.accounts,
    forecastAccount: home.forecast.account,
    anchor: home.forecast.anchor,
  };
  const pick = (id: HomeGroupId) => {
    const next = open.includes(id) ? open.filter((o) => o !== id) : [...open, id];
    setOpen(next);
    writeOpen(next);
  };
  const recentCard = (
    <section aria-labelledby="home-recent" key="recent" className="home-group__wide">
      <div className="entries-month">
        <h2 className="section-title" id="home-recent">
          Recent entries
        </h2>
        <Link to={ENTRIES_PATH}>See all</Link>
      </div>
      {recent && recent.length > 0 ? (
        <List card>
          {recent.map((e) => (
            <EntryRow
              key={e.id}
              entry={e}
              lookups={lookups}
              onOpen={() => navigate(`/entries/${e.id}`)}
            />
          ))}
        </List>
      ) : (
        <Card>
          <Illustration name="sprout" tone="a2" />
          <p>Nothing yet. Tap + to add what you spent or earned.</p>
        </Card>
      )}
      <CardSource text={homeCardSource("recent", sourceFacts)} />
    </section>
  );

  return (
    <>
      <ScreenHeader eyebrow={dateLine} title={greeting} />
      <div className="home-focus">
        <TrialCard />
        <RestoreOffer />
        {layout.ready ? cards.kept : null}
        {moveShown ? (
          <div className="home-group__card">
            {cards.move}
            <CardSource text={homeCardSource("move", sourceFacts)} />
          </div>
        ) : null}
        {groups.length > 0 && picked && picked.length > 0 ? <WhyFirst picked={picked} /> : null}
        {groups.length > 0 ? (
          <fieldset className="home-parents">
            <legend className="sr-only">See more</legend>
            {groupsInOrder.map((g) => (
              <button
                key={g.id}
                type="button"
                className={`home-parent${open.includes(g.id) ? " home-parent--open" : ""}`}
                aria-expanded={open.includes(g.id)}
                aria-controls={`home-group-${g.id}`}
                onClick={() => pick(g.id)}
              >
                {g.label}
              </button>
            ))}
          </fieldset>
        ) : null}
        {groupsInOrder
          .filter((g) => open.includes(g.id))
          .map((g) => (
            <div key={g.id} id={`home-group-${g.id}`} className="home-group">
              {g.ids.map((id) =>
                id === "recent" ? (
                  recentCard
                ) : (
                  <div key={id} className="home-group__card">
                    {/* Second level (December 10, 2026): short until tapped, by the person's choice. */}
                    <ShortCard
                      openKey={`home:${id}`}
                      title={CARD_INFO.get(id)?.title ?? id}
                      line={CARD_INFO.get(id)?.line ?? ""}
                      short={isShort(layout, id)}
                      startOpen={focusPriorities && id === "priorities"}
                    >
                      {cards[id]}
                    </ShortCard>
                    <CardSource text={homeCardSource(id, sourceFacts)} />
                  </div>
                ),
              )}
            </div>
          ))}
        <StorageCard />
        <Button
          variant="ghost"
          size="sm"
          className="home__customize"
          onClick={() => setCustomizing(true)}
        >
          Customize Home
        </Button>
      </div>
      <CustomizeHome open={customizing} onClose={() => setCustomizing(false)} layout={layout} />
    </>
  );
}

/** Where it went in one line: the month's spending so far and its biggest category. */
function spentLine(
  totals: {
    out_cents: number;
    by_category: Array<{ category_id: string | null; out_cents: number }>;
  },
  categories: Map<string, { name: string }> | undefined,
): string {
  const top = [...totals.by_category].sort((x, y) => y.out_cents - x.out_cents)[0];
  const name = top?.category_id ? categories?.get(top.category_id)?.name : null;
  return `${formatCents(totals.out_cents)} so far${name ? ` · most on ${name}` : ""}`;
}

/** A card's source and date, small and grey under it (owner, December 14, 2026). */
function CardSource({ text }: { text: string | null }) {
  return text ? <p className="card-source">{text}</p> : null;
}
