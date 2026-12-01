import "../home/home.css";
import "./firstLook.css";

import { Button, buttonClass, Card } from "@stackd/ui";
import { type ReactNode, useEffect, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router";
import { ScreenHeader } from "../../app/layout/ScreenHeader.tsx";
import { Word } from "../../app/layout/Word.tsx";
import { useDb } from "../../data/DbProvider.tsx";
import { ignoreClosed, type PaySettings, type StackdDb } from "../../data/db.ts";
import { monthlyTakeHome } from "../../engine/bridge.ts";
import { addDaysIso } from "../../lib/dates.ts";
import { formatCents, formatDay, formatMonth, todayIso } from "../../lib/format.ts";
import { compareText } from "../../lib/order.ts";
import { owesNothing } from "../bills/useLinkedCards.ts";
import { alwaysTransfer, undoAlwaysTransfer } from "../entries/transferRules.ts";
import { useLookups } from "../entries/useEntries.ts";
import { paidHow, useMonthlyPay } from "../forecast/payLine.ts";
import {
  confirmSuggestion,
  dismissSuggestion,
  type Suggestion,
  suggestionInterval,
} from "../forecast/useRecurring.ts";
import { HeroBars } from "../home/HomeVisuals.tsx";
import { BalanceRunway } from "../insights/InsightCard.tsx";
import { keptOf } from "../money/kept.ts";
import { KIND_NAMES } from "../subscriptions/kinds.ts";
import { FIRST_LOOK_SEEN } from "./seen.ts";
import { type FoundView, type HeadsUp, PAY_FREQUENCY, useFirstLook } from "./useFirstLook.ts";

/** What the link page hands over: the bank's name and any note worth keeping. */
export interface FirstLookState {
  banks?: string;
  notes?: string[];
  /** The accounts Qash doesn't read (a CD, a loan), named only behind See which. */
  skipped?: string[];
}

/**
 * First look (owner, November 29, 2026): what Qash found, the moment a bank is first linked.
 * Every card is a word, one line and a picture; nothing longer (owner: "no one will read long
 * lines"). Until payday leads, and when money runs short before payday it leads in red with the
 * heads-up right under it. Shown once; See my Home goes on to Home.
 */
export function FirstLook() {
  const { db } = useDb();
  const navigate = useNavigate();
  const state = (useLocation().state ?? {}) as FirstLookState;
  const today = todayIso();
  const look = useFirstLook(today);
  const lookups = useLookups();

  useEffect(() => {
    void db.settings
      .put({ key: FIRST_LOOK_SEEN, value: today, updated_at: new Date().toISOString() })
      .catch(ignoreClosed);
  }, [db, today]);

  const projection = look.forecast.projection;
  // A paycheck was found but isn't Budget's pay yet: the forecast has no income, so it would
  // say Short to someone paid every two weeks (found by the timeline evaluation). Ask instead.
  const askPay = look.found?.paycheck ?? null;
  const monthlyPay = useMonthlyPay(askPay);
  const short = !askPay && Boolean(projection?.shortfall) && !look.forecast.needsBalance;

  const payday = (
    <Card
      as="section"
      aria-labelledby="fl-payday"
      className={short ? "fl-card fl-card--short" : "fl-card"}
    >
      <p className="fl-eyebrow" id="fl-payday">
        {look.safe?.payday ? "Until payday" : "Next 30 days"}
      </p>
      {askPay ? (
        <>
          <Word>Pay</Word>
          {/* The month's total first; how it arrives after (owner, November 30, 2026). */}
          <p className="fl-line">
            <strong>
              {monthlyPay !== null
                ? `${formatCents(monthlyPay)} a month`
                : formatCents(askPay.expected_cents)}
            </strong>{" "}
            · {paidHow(askPay)}
          </p>
          <div className="fl-actions">
            <Button size="sm" onClick={() => void setPayFrom(db, askPay)}>
              Use it as my pay
            </Button>
          </div>
        </>
      ) : look.forecast.loading || !projection ? (
        <p className="fl-line">Working it out…</p>
      ) : short && projection ? (
        <>
          <div className="fl-head">
            <Word>Short</Word>
            <span className="fl-big">{formatCents(projection.short_by_cents)}</span>
          </div>
          <p className="fl-line">
            On {formatDay(projection.first_short_date ?? projection.lowest_date)}
            {look.safe?.payday ? ", before payday" : ""}
          </p>
        </>
      ) : (
        <>
          <Word>Covered</Word>
          <p className="fl-line">
            {look.safe ? (
              <>
                <strong>{formatCents(look.safe.per_day_cents)} a day</strong> to spend
                {look.safe.payday ? ` until ${formatDay(look.safe.payday)}` : ""}
              </>
            ) : (
              "No shortfall expected"
            )}
          </p>
        </>
      )}
      {!askPay && projection && !look.forecast.needsBalance ? (
        <BalanceRunway
          days={projection.days.filter((d) => d.date >= today)}
          cushionCents={look.forecast.bufferCents}
          endLabel={formatDay(projection.days[projection.days.length - 1]?.date ?? today)}
        />
      ) : null}
      {short ? (
        <div className="fl-actions">
          <Link to="/what-if" className={buttonClass({ size: "sm" })}>
            Try a fix
          </Link>
          <Link to="/forecast" className={buttonClass({ size: "sm", variant: "secondary" })}>
            What's due
          </Link>
        </div>
      ) : null}
    </Card>
  );

  const net = look.lastMonth ? keptOf(look.lastMonth.totals) : 0;
  const lastMonth = look.lastMonth ? (
    <Card as="section" aria-labelledby="fl-month" className="fl-card">
      <p className="fl-eyebrow" id="fl-month">
        {formatMonth(look.lastMonth.start)}
      </p>
      <div className="fl-head">
        <Word>{net >= 0 ? "Kept" : "Over"}</Word>
        <span className="fl-big">{formatCents(Math.abs(net))}</span>
      </div>
      <p className="fl-line">
        {net >= 0 ? "More came in than went out." : "More went out than came in."}
      </p>
      <HeroBars
        inCents={look.lastMonth.totals.in_cents}
        outCents={look.lastMonth.totals.out_cents}
      />
    </Card>
  ) : null;

  const found = look.found ? <FoundCard found={look.found} /> : null;

  const card = look.card ? (
    <Card as="section" aria-labelledby="fl-card" className="fl-card fl-card--row">
      <div className="fl-grow">
        <p className="fl-eyebrow" id="fl-card">
          {look.card.view.account.last4
            ? `Card ••${look.card.view.account.last4}`
            : look.card.view.account.label}
        </p>
        {look.card.view.plan && look.card.view.plan.remaining_cents > 0 ? (
          <>
            <div className="fl-head">
              <Word>Due</Word>
              <span className="fl-big">{formatCents(look.card.view.plan.remaining_cents)}</span>
            </div>
            <p className="fl-line">
              {look.card.view.plan.due_date && !staleDue(look.card.view.plan.due_date, today)
                ? `By ${formatDay(look.card.view.plan.due_date)}`
                : look.card.view.detail.statement_date
                  ? `Last statement ${formatDay(look.card.view.detail.statement_date)}`
                  : "Last statement"}
              {look.card.interestCents
                ? ` · pay it all, skip ${formatCents(look.card.interestCents)} interest`
                : ""}
            </p>
          </>
        ) : owesNothing(look.card.view) ? (
          <>
            <Word>Clear</Word>
            <p className="fl-line">$0 owed · nothing due</p>
          </>
        ) : (
          <>
            <Word>Paid</Word>
            <p className="fl-line">
              {look.card.view.detail.due_date &&
              compareText(look.card.view.detail.due_date, today) >= 0
                ? `Next due ${formatDay(look.card.view.detail.due_date)}`
                : "Statement paid in full"}
            </p>
          </>
        )}
      </div>
      <LimitRing bps={look.card.view.utilization.utilization_bps} />
    </Card>
  ) : null;

  const heads =
    look.headsUp.length > 0 ? (
      <section aria-labelledby="fl-heads" className="fl-heads">
        <h2 className="fl-heads__title" id="fl-heads">
          Heads up
        </h2>
        <ul className="fl-heads__list">
          {look.headsUp.map((h) => (
            <li key={`${h.kind}:${headsKey(h)}`}>
              {h.kind === "transfer_ask" ? (
                <TransferAskRow ask={h} />
              ) : (
                <Link to={h.to} className="fl-heads__row">
                  <HeadsIcon kind={h.kind} />
                  <span className="fl-heads__text">
                    {headsText(h, (id) => lookups?.categories.get(id)?.name ?? "A category")}
                  </span>
                  <svg
                    width="16"
                    height="16"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    aria-hidden="true"
                    className="fl-heads__chev"
                  >
                    <path d="M9 6l6 6-6 6" />
                  </svg>
                </Link>
              )}
            </li>
          ))}
        </ul>
      </section>
    ) : null;

  const order: ReactNode[] = short
    ? [payday, heads, lastMonth, found, card]
    : [payday, lastMonth, found, card, heads];

  return (
    <>
      <ScreenHeader title="Your first look" actions={null} />
      <div className="fl">
        <p className="fl-linked">
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.4"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M5 12.5l4.5 4.5L19 7.5" />
          </svg>
          {state.banks ? `${state.banks} linked` : "Linked"}
        </p>
        <p className="fl-sub">{short ? "One thing first." : "Your year at a glance."}</p>
        {order.map((node, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: a fixed order of named cards
          <div key={i}>{node}</div>
        ))}
        {(state.notes ?? []).map((n) => (
          <p className="fl-note" key={n}>
            {n}
          </p>
        ))}
        {state.skipped && state.skipped.length > 0 ? (
          <details className="fl-note fl-skipped">
            <summary>See which</summary>
            <ul>
              {state.skipped.map((name) => (
                <li key={name}>{name}</li>
              ))}
            </ul>
          </details>
        ) : null}
        <p className="fl-note">More history may still be arriving · cards fill in on their own</p>
        <Button block onClick={() => navigate("/")}>
          See my Home
        </Button>
      </div>
    </>
  );
}

/** A due date more than 45 days gone is old issuer data (a 2020 date on a card linked today,
 * November 29, 2026): the balance is shown without it. */
const STALE_DUE_DAYS = 45;
function staleDue(due: string, today: string): boolean {
  return compareText(due, addDaysIso(today, -STALE_DUE_DAYS)) < 0;
}

/** Budget's pay from the paycheck the recurring rule found (as Home's Found card does). */
async function setPayFrom(db: StackdDb, p: Suggestion): Promise<void> {
  const frequency = PAY_FREQUENCY[p.interval] as PaySettings["frequency"];
  const days =
    frequency === "semimonthly" ? p.days : frequency === "monthly" && p.day ? [p.day] : null;
  const settings: PaySettings = {
    amount_cents: p.expected_cents,
    frequency,
    next_payday: p.next_date,
    monthly_cents: await monthlyTakeHome(p.expected_cents, frequency),
    ...(days ? { days } : {}),
  };
  await db.settings.put({ key: "pay", value: settings, updated_at: new Date().toISOString() });
  // The pay settings carry the paycheck into the forecast; a series would count it twice.
  await dismissSuggestion(db, p);
}

function FoundCard({ found }: { found: FoundView }) {
  const { db } = useDb();
  const [busy, setBusy] = useState(false);
  const toConfirm = found.bulk.length > 0 || found.paycheck !== null;
  const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  const parts = [
    found.subscriptionCount > 0
      ? count(found.subscriptionCount, "subscription", "subscriptions")
      : null,
    found.bills.length > 0 ? count(found.bills.length, "bill", "bills") : null,
    found.paycheck ? paidHow(found.paycheck) : null,
  ].filter((p): p is string => p !== null);
  if (parts.length === 0) return null;
  const items = found.cost?.items ?? [];
  const top = items.slice(0, 3);
  const rest = items.slice(3);
  const total = found.cost?.yearly_cents ?? 0;

  async function confirmAll() {
    setBusy(true);
    try {
      // Pay first: it is what Until payday needs (November 29, 2026).
      if (found.paycheck) await setPayFrom(db, found.paycheck);
      for (const s of found.bulk) await confirmSuggestion(db, s);
    } catch (err) {
      // Signed out (or the device's data erased) part way: the rest just stops.
      ignoreClosed(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card as="section" aria-labelledby="fl-found" className="fl-card">
      <p className="fl-eyebrow" id="fl-found">
        {total > 0 ? "Subscriptions" : "Regular money"}
      </p>
      <div className="fl-head">
        <Word>Found</Word>
        {total > 0 ? (
          <span className="fl-big">
            {formatCents(total)}
            <span className="fl-unit"> a year</span>
          </span>
        ) : null}
      </div>
      <p className="fl-line">{parts.join(" · ")}</p>
      {top.length > 0 ? (
        <>
          <div className="fl-split" aria-hidden="true">
            {top.map((it, i) => (
              <span
                key={it.id}
                className={`fl-split__part fl-split__part--${i + 1}`}
                style={{ flexGrow: it.yearly_cents }}
              />
            ))}
            {rest.length > 0 ? (
              <span
                className="fl-split__part fl-split__part--rest"
                style={{ flexGrow: rest.reduce((n, it) => n + it.yearly_cents, 0) }}
              />
            ) : null}
          </div>
          <ul className="fl-legend" aria-label="Biggest subscriptions, a year">
            {top.map((it, i) => (
              <li key={it.id}>
                <span className={`fl-dot fl-split__part--${i + 1}`} aria-hidden="true" />
                {it.label} {formatCents(it.yearly_cents)}
              </li>
            ))}
            {rest.length > 0 ? (
              <li>
                <span className="fl-dot fl-split__part--rest" aria-hidden="true" />
                {rest.length} more
              </li>
            ) : null}
          </ul>
        </>
      ) : null}
      <div className="fl-actions">
        {toConfirm ? (
          <Button size="sm" onClick={confirmAll} disabled={busy}>
            {busy ? "Confirming…" : "Confirm all"}
          </Button>
        ) : null}
        <Link
          to={total > 0 ? "/subscriptions" : "/bills"}
          className={buttonClass({ size: "sm", variant: "secondary" })}
        >
          Review
        </Link>
      </div>
    </Card>
  );
}

/** The card's limit used as a ring, with the percent inside. */
function LimitRing({ bps }: { bps: number | null }) {
  if (bps === null) return null;
  const pct = Math.round(bps / 100);
  const r = 30;
  const c = 2 * Math.PI * r;
  const filled = Math.min(1, bps / 10000) * c;
  return (
    <svg
      width="76"
      height="76"
      viewBox="0 0 76 76"
      role="img"
      aria-label={`${pct} percent of the limit used`}
      className="fl-ring"
    >
      <circle cx="38" cy="38" r={r} className="fl-ring__track" />
      <circle
        cx="38"
        cy="38"
        r={r}
        className={pct > 30 ? "fl-ring__fill fl-ring__fill--high" : "fl-ring__fill"}
        strokeDasharray={`${filled} ${c}`}
        transform="rotate(-90 38 38)"
      />
      <text x="38" y="40" textAnchor="middle" className="fl-ring__pct">
        {pct}%
      </text>
      <text x="38" y="54" textAnchor="middle" className="fl-ring__used">
        used
      </text>
    </svg>
  );
}

/**
 * Money moved to an account that isn't here (owner, November 29, 2026): asked once, one tap
 * marks it and every one like it as a transfer, with Undo.
 */
function TransferAskRow({ ask }: { ask: Extract<HeadsUp, { kind: "transfer_ask" }> }) {
  const { db } = useDb();
  const [done, setDone] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <div className="fl-heads__row">
      <HeadsIcon kind="transfer_ask" />
      <span className="fl-heads__text">
        {done ? (
          <>
            <strong>{ask.label}</strong> not counted from now on
          </>
        ) : (
          <>
            <strong>{ask.label}</strong> {formatCents(ask.cents)} · moved to savings?
          </>
        )}
      </span>
      {done ? (
        <Button
          size="sm"
          variant="secondary"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            await undoAlwaysTransfer(db, ask.key, done);
            setDone(null);
            setBusy(false);
          }}
        >
          Undo
        </Button>
      ) : (
        <Button
          size="sm"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            setDone(await alwaysTransfer(db, ask.key));
            setBusy(false);
          }}
        >
          Don't count it
        </Button>
      )}
    </div>
  );
}

function headsKey(h: HeadsUp): string {
  return h.kind === "usual" ? h.categoryId : h.label;
}

const MANY = new Map(KIND_NAMES.map((k) => [k.kind, k.many] as const));

export function headsText(h: HeadsUp, categoryName: (id: string) => string): ReactNode {
  switch (h.kind) {
    case "transfer_ask":
      return <strong>{h.label}</strong>;
    case "check":
      return (
        <>
          <strong>{h.label}</strong> · fixes your month
        </>
      );
    case "card_due":
      return (
        <>
          <strong>{h.label}</strong> due{" "}
          {h.days === 0 ? "today" : h.days === 1 ? "tomorrow" : `in ${h.days} days`}
        </>
      );
    case "price":
      return (
        <>
          <strong>{h.label}</strong> went up to {formatCents(h.toCents)}
        </>
      );
    case "duplicate":
      return (
        <>
          <strong>
            {h.count} {MANY.get(h.label) ?? "of a kind"}
          </strong>{" "}
          · {formatCents(h.monthlyCents)} a month
        </>
      );
    case "usual":
      return (
        <>
          <strong>{categoryName(h.categoryId)}</strong> {formatCents(h.increaseCents)} more than
          usual
        </>
      );
  }
}

function HeadsIcon({ kind }: { kind: HeadsUp["kind"] }) {
  const path =
    kind === "transfer_ask" ? (
      <path d="M4 12h12M12 6l6 6-6 6" />
    ) : kind === "check" ? (
      <path d="M5 12l4 4 10-10" />
    ) : kind === "card_due" ? (
      <>
        <rect x="3" y="6" width="18" height="13" rx="2" />
        <path d="M3 10h18" />
      </>
    ) : kind === "price" ? (
      <path d="M7 17L17 7M9 7h8v8" />
    ) : kind === "duplicate" ? (
      <>
        <rect x="8" y="8" width="12" height="12" rx="2" />
        <path d="M4 16V6a2 2 0 0 1 2-2h10" />
      </>
    ) : (
      <path d="M4 16l6-6 4 4 6-6" />
    );
  return (
    <span className={`fl-icon fl-icon--${kind}`} aria-hidden="true">
      <svg
        aria-hidden="true"
        width="18"
        height="18"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {path}
      </svg>
    </span>
  );
}
