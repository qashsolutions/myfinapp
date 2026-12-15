import { Button, buttonClass } from "@stackd/ui";
import { useLiveQuery } from "dexie-react-hooks";
import { useEffect, useState } from "react";
import { Link } from "react-router";
import { Word } from "../../app/layout/Word.tsx";
import { useDb } from "../../data/DbProvider.tsx";
import { type Entry, ignoreClosed } from "../../data/db.ts";
import { parseAmount } from "../../engine/bridge.ts";
import { formatCents, formatDay } from "../../lib/format.ts";
import { DebtSheet } from "../bills/DebtSheet.tsx";
import {
  applyCheck,
  applyHousingExtras,
  applyPayMonths,
  CHOICE_LABEL,
  type CheckChoice,
  type CheckRow,
  loadCheckRows,
  merchantOf,
  usualPaid,
} from "./check.ts";

/** A card's issuer as people say it: the first word of its tidied name ("Citi"). */
const issuer = (r: CheckRow) => r.label.split(" ")[0] ?? r.label;

/**
 * Check, at the top of a month on Money in & out (owner decision, November 30, 2026): the rows
 * that change a month most, each asked once. One card like Found on Bills: Select all, a tick
 * and a choice per row, one Confirm. Hidden when there's nothing to ask.
 */
export function CheckCard({
  entries,
  monthStart,
}: {
  entries: Entry[] | undefined;
  /** The month on screen's first day: pay from the month before's last days is asked here too. */
  monthStart?: string | null;
}) {
  const { db } = useDb();
  const data = useLiveQuery(
    () => loadCheckRows(db, entries ?? [], monthStart ?? null),
    [db, entries, monthStart],
  );
  // A mortgage payment that arrived since the extra was set gets it split off too: run again
  // whenever the month's entries change.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `entries` changing is the trigger
  useEffect(() => {
    applyHousingExtras(db).catch(ignoreClosed);
    applyPayMonths(db).catch(ignoreClosed);
  }, [db, entries]);
  const [extra, setExtra] = useState<Record<string, string>>({});
  const [choice, setChoice] = useState<Record<string, CheckChoice>>({});
  const [skipped, setSkipped] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [missing, setMissing] = useState<string | null>(null);

  // Track it: the card's sheet with its name and usual payment filled in (November 30, 2026).
  const [tracking, setTracking] = useState<{
    row: CheckRow;
    prefill: { label: string; payee: string; usualCents: number | null };
  } | null>(null);
  async function openTrack(r: CheckRow) {
    setTracking({
      row: r,
      prefill: {
        label: issuer(r),
        payee: merchantOf(r.entry),
        usualCents: await usualPaid(db, r.entry),
      },
    });
  }

  const rows = data ?? [];
  if (rows.length === 0) return null;
  const chosen = rows.filter((r) => !skipped.has(r.key));
  const all = chosen.length === rows.length;
  const none = chosen.length === 0;
  const pick = (r: CheckRow) => choice[r.key] ?? (r.choices[0] as CheckChoice);

  async function confirm() {
    // Never a dead button: with nothing ticked, say so.
    if (none) {
      setMissing("Tick at least one to confirm.");
      return;
    }
    // A mortgage's extra to principal: a whole amount below the payment, or say what's wrong.
    const extras = new Map<string, number>();
    for (const r of chosen) {
      const text = (extra[r.key] ?? "").trim();
      if (r.kind !== "housing" || pick(r) !== "mortgage" || !text) continue;
      let cents: number;
      try {
        cents = await parseAmount(text);
      } catch {
        cents = -1;
      }
      if (cents <= 0 || cents >= r.entry.amount_cents) {
        setMissing(`Extra to principal: under ${formatCents(r.entry.amount_cents)}.`);
        return;
      }
      extras.set(r.key, cents);
    }
    setBusy(true);
    try {
      for (const r of chosen) await applyCheck(db, r, pick(r), new Date(), extras.get(r.key) ?? 0);
    } catch (err) {
      ignoreClosed(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="sk-card found-bills" aria-labelledby="check-h">
      <p className="sk-card__eyebrow" id="check-h">
        This month
      </p>
      <Word>Check</Word>
      <p>
        {rows.length} {rows.length === 1 ? "row" : "rows"} to check · fixes your month
      </p>
      <label className="found-all">
        <input
          type="checkbox"
          checked={all}
          ref={(el) => {
            if (el) el.indeterminate = !all && !none;
          }}
          onChange={(e) => {
            setMissing(null);
            setSkipped(e.target.checked ? new Set() : new Set(rows.map((r) => r.key)));
          }}
        />
        <span>Select all</span>
      </label>
      <ul className="found-rows" aria-label="Rows to check">
        {rows.map((r) => (
          <li key={r.key}>
            <section className="found-row" aria-label={`Check: ${r.label}`}>
              <input
                type="checkbox"
                className="found-row__tick"
                aria-label={`Confirm ${r.label}`}
                checked={!skipped.has(r.key)}
                onChange={(e) => {
                  setMissing(null);
                  setSkipped((prev) => {
                    const next = new Set(prev);
                    if (e.target.checked) next.delete(r.key);
                    else next.add(r.key);
                    return next;
                  });
                }}
              />
              <span className="found-row__text">
                <span className="found-row__name">{r.label}</span>
                <span className="found-row__meta">
                  {formatCents(r.entry.amount_cents)} · {formatDay(r.entry.date)}
                  {r.usualCents !== undefined ? ` · usually ${formatCents(r.usualCents)}` : ""}
                </span>
              </span>
              <span className="found-row__actions check-row__actions">
                {r.kind === "card" ? (
                  <Button
                    size="sm"
                    variant="primary"
                    aria-label={`Track ${issuer(r)}`}
                    title="Add balance and rate. See your payoff date."
                    onClick={() => void openTrack(r)}
                  >
                    <ActionIcon name="track" />
                    Track it
                  </Button>
                ) : null}
                {(r.kind === "card" ? [] : r.choices).map((c) => (
                  <Button
                    key={c}
                    size="sm"
                    variant={pick(r) === c ? "primary" : "ghost"}
                    aria-pressed={pick(r) === c}
                    title={CHOICE_TIP[c]}
                    onClick={() => setChoice((prev) => ({ ...prev, [r.key]: c }))}
                  >
                    <ActionIcon name={pick(r) === c ? "on" : "off"} />
                    {r.labels?.[c] ?? CHOICE_LABEL[c]}
                  </Button>
                ))}
                {r.kind === "one_off" ? (
                  <Link
                    to={`/entries/${r.entry.id}`}
                    className={buttonClass({ variant: "ghost", size: "sm" })}
                    aria-label={`Edit ${r.label}`}
                    title="Open the entry to fix it"
                  >
                    <ActionIcon name="edit" />
                    Edit
                  </Link>
                ) : null}
                {r.kind === "card" ? (
                  <Link
                    to="/me/linking"
                    className={buttonClass({ variant: "ghost", size: "sm" })}
                    title="See this card's own purchases and due dates"
                  >
                    <ActionIcon name="link" />
                    Link {issuer(r)}
                  </Link>
                ) : null}
              </span>
              {r.kind === "housing" && pick(r) === "mortgage" ? (
                <label className="check-extra">
                  <span>Extra to principal (optional)</span>
                  <input
                    className="sk-input"
                    inputMode="decimal"
                    placeholder="$0"
                    value={extra[r.key] ?? ""}
                    onChange={(e) => {
                      setMissing(null);
                      setExtra((prev) => ({ ...prev, [r.key]: e.target.value }));
                    }}
                  />
                </label>
              ) : null}
            </section>
          </li>
        ))}
      </ul>
      {missing ? (
        <p className="auth__error" role="alert">
          {missing}
        </p>
      ) : null}
      <DebtSheet
        open={tracking !== null}
        debt={null}
        prefill={tracking?.prefill ?? null}
        onClose={() => setTracking(null)}
        onSaved={() => {
          // Tracked: the card's payments are answered, kept as spending until it's linked.
          if (tracking) applyCheck(db, tracking.row, "spent").catch(ignoreClosed);
        }}
      />
      <Button block onClick={confirm} disabled={busy}>
        {busy ? "Confirming…" : none ? "Confirm" : `Confirm ${chosen.length}`}
      </Button>
    </section>
  );
}

/** What each choice does, on hover where there is one (the word itself says it on a phone). */
const CHOICE_TIP: Record<CheckChoice, string> = {
  saved: "Count it as saved",
  spent: "Count it as spending",
  income: "Count it as money in",
  not_income: "Leave it out of money in",
  mortgage: "Name the category Mortgage",
  rent: "Name the category Rent",
  looks_right: "Keep it as it is",
  next_month: "Count this pay next month",
  this_month: "Count this pay in its own month",
  paid_card: "Paying off the card: not income",
  refund_back: "Money back on something bought",
  refund_in: "Money back: counts against what was bought",
};

/**
 * One small icon before each action's word (owner, November 30, 2026): a filled or empty circle
 * for the choice, the familiar chain for Link, a pencil for Edit, a target for Track it. Never
 * an icon alone: the word stays, so it reads the same on a phone with no hover.
 */
function ActionIcon({ name }: { name: "on" | "off" | "link" | "edit" | "track" }) {
  const path =
    name === "on" ? (
      <>
        <circle cx="12" cy="12" r="9" />
        <path d="M8 12.5l2.5 2.5L16 9.5" />
      </>
    ) : name === "off" ? (
      <circle cx="12" cy="12" r="9" />
    ) : name === "link" ? (
      <>
        <path d="M10 14a4 4 0 0 0 5.66 0l3-3a4 4 0 0 0-5.66-5.66l-1 1" />
        <path d="M14 10a4 4 0 0 0-5.66 0l-3 3a4 4 0 0 0 5.66 5.66l1-1" />
      </>
    ) : name === "edit" ? (
      <path d="M4 20h4L18.5 9.5a2.1 2.1 0 0 0-3-3L5 17v3zM14 7l3 3" />
    ) : (
      <>
        <circle cx="12" cy="12" r="8" />
        <circle cx="12" cy="12" r="4" />
        <circle cx="12" cy="12" r="0.5" />
      </>
    );
  return (
    <svg
      className="check-icon"
      aria-hidden="true"
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {path}
    </svg>
  );
}
