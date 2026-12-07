import { Button, Card, Sheet } from "@stackd/ui";
import { useState } from "react";
import { useNavigate } from "react-router";
import { Word } from "../../app/layout/Word.tsx";
import { useDb } from "../../data/DbProvider.tsx";
import type { StubResult } from "../../engine/bridge.ts";
import { formatCents, formatCentsTidy, formatDay } from "../../lib/format.ts";
import { PdfPick } from "./PdfPick.tsx";
import { GROUP_NAMES } from "./StubForm.tsx";
import type { Paycheck } from "./usePaycheck.ts";
import { payIsFine, removeStub, type StubView, stubAsPay } from "./useStubView.ts";

const NAMES: Record<StubResult["groups"][number]["group"], string> = {
  take_home: "Take-home",
  ...GROUP_NAMES,
};

const pct = (bps: number | null) => `${Math.round((bps ?? 0) / 100)}%`;

/** One bar from gross to take-home, a part per group (Paycheck P.2). */
export function StubBar({ breakdown }: { breakdown: StubResult }) {
  const label = breakdown.groups.map((g) => `${NAMES[g.group]} ${formatCents(g.cents)}`).join(", ");
  return (
    <div className="pc-stack" role="img" aria-label={label}>
      {breakdown.groups.map((g) => (
        <span
          key={g.group}
          className={`pc-part pc-part--${g.group}`}
          style={{ flexGrow: Math.max(1, g.bps ?? 0) }}
        />
      ))}
    </div>
  );
}

/** "See where the rest went": no stub yet. A stub PDF, or type it once. */
export function StartStubCard({ employer }: { employer: string }) {
  const navigate = useNavigate();
  return (
    <Card as="div" role="group" aria-label="Where the rest went">
      <Word>Start</Word>
      <p className="sk-card__hero sk-card__hero--empty">See where the rest went</p>
      <p>Your bank shows what landed. Your stub shows the rest.</p>
      <div className="pc-ways">
        <PdfPick
          title="Add your pay stub"
          sub="A PDF from your payroll site."
          onRead={(stub) => navigate("/paycheck/stub", { state: { prefill: stub, employer } })}
        />
        <Button
          variant="secondary"
          onClick={() => navigate("/paycheck/stub", { state: { employer } })}
        >
          Type my pay stub
        </Button>
      </div>
      <p className="auth__fineprint">Read on this device. Numbers and names only.</p>
    </Card>
  );
}

/** The breakdown: how much reached you, the bar, each group, and which stub it is from. */
export function BreakdownCard({ p, view }: { p: Paycheck; view: StubView }) {
  const { db } = useDb();
  const navigate = useNavigate();
  const [removing, setRemoving] = useState(false);
  const b = view.breakdown;
  const stub = view.latest;
  if (!b || !stub) return null;
  const home = b.groups[0];
  return (
    <Card as="div" role="group" aria-label="Where it went">
      <Word>Reached</Word>
      <p className="sk-card__hero">
        {pct(home?.bps ?? null)} <span className="sk-card__hero-unit">reached you</span>
      </p>
      <p>
        {formatCentsTidy(b.gross_cents)} earned → {formatCentsTidy(b.net_cents)} in your bank.
      </p>
      <StubBar breakdown={b} />
      <ul className="pc-groups">
        {b.groups.map((g) => {
          const parts = stub.lines.filter((l) => l.group === g.group);
          return (
            <li key={g.group}>
              <span className={`pc-dot pc-part--${g.group}`} aria-hidden="true" />
              <span>
                {NAMES[g.group]}
                {parts.length ? (
                  <span className="pc-sub">
                    {parts.map((l) => `${l.label} ${formatCentsTidy(l.cents)}`).join(" · ")}
                  </span>
                ) : null}
              </span>
              <strong>{formatCents(g.cents)}</strong>
            </li>
          );
        })}
      </ul>
      <p className="pc-line">
        {view.same ? "Same as" : "From"} your {formatDay(stub.pay_date)} stub.
      </p>
      {view.offerPay && p.source === "bank" ? (
        <Button variant="secondary" onClick={() => void stubAsPay(db, p, b.net_cents)}>
          Use {formatCentsTidy(b.net_cents)} as my pay
        </Button>
      ) : null}
      <button
        type="button"
        className="auth__link"
        onClick={() => navigate("/paycheck/stub", { state: { employer: p.employer_key } })}
      >
        Add a newer stub
      </button>
      <button type="button" className="auth__link" onClick={() => setRemoving(true)}>
        Remove this stub
      </button>
      <Sheet open={removing} onClose={() => setRemoving(false)} title="Remove this stub?">
        <p>Its numbers leave this device and your backup.</p>
        <p>Your paychecks from the bank stay.</p>
        {/* Keep it comes first, so the sheet opens on the safe choice */}
        <Button variant="secondary" block onClick={() => setRemoving(false)}>
          Keep it
        </Button>
        <Button
          variant="danger"
          block
          onClick={() => {
            setRemoving(false);
            void removeStub(db, stub.id);
          }}
        >
          Remove stub
        </Button>
      </Sheet>
    </Card>
  );
}

/** A changed paycheck, asked once: add the new stub, or it's fine. On Home and the screen. */
export function AskCard({ p, home = false }: { p: Paycheck; home?: boolean }) {
  const { db } = useDb();
  const navigate = useNavigate();
  const s = p.summary;
  if (!s?.latest || s.change_cents === null) return null;
  const pair = s.recent.slice(-2);
  const top = Math.max(...pair.map((r) => r.amount_cents));
  return (
    <Card as="div" role="group" aria-label="Your paycheck changed">
      {home ? <p className="sk-card__eyebrow">Paycheck</p> : null}
      <Word>Changed</Word>
      <p className="sk-card__hero sk-card__hero--empty">
        {s.change_cents < 0 ? "−" : "+"}
        {formatCentsTidy(Math.abs(s.change_cents))}
      </p>
      <p>
        This paycheck was {formatCentsTidy(s.latest.amount_cents)}, not{" "}
        {formatCentsTidy(s.usual_cents ?? 0)}.
      </p>
      {pair.length === 2 ? (
        <ul className="pc-pair">
          {pair.map((r, i) => (
            <li key={r.date}>
              <span>{formatDay(r.date)}</span>
              <span className="pc-pair__track">
                <span
                  className={`pc-pair__bar${i === 1 ? " pc-pair__bar--now" : ""}`}
                  style={{ width: `${Math.round((r.amount_cents / top) * 100)}%` }}
                />
              </span>
              <strong>{formatCentsTidy(r.amount_cents)}</strong>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="pc-actions">
        <Button onClick={() => navigate("/paycheck/stub", { state: { employer: p.employer_key } })}>
          Add new stub
        </Button>
        <Button
          variant="secondary"
          onClick={() => (p.latest_entry_id ? void payIsFine(db, p.latest_entry_id) : undefined)}
        >
          It's fine
        </Button>
      </div>
    </Card>
  );
}

/** Two stubs compared: the line that moved most, and what that is in a year. */
export function MovedCard({ view }: { view: StubView }) {
  const c = view.compare;
  const top = c?.top;
  if (!c || !top) return null;
  const word = top.change_cents > 0 ? "up" : "down";
  return (
    <Card as="div" role="group" aria-label="What changed">
      <Word>Changed</Word>
      <p className="sk-card__hero sk-card__hero--empty">
        {top.label} {word} {formatCentsTidy(Math.abs(top.change_cents))}
      </p>
      <p>
        {c.yearly_cents !== null
          ? `That's ${formatCentsTidy(Math.abs(c.yearly_cents))} a year.`
          : ""}
        {c.moved.length === 1 ? " Everything else is the same." : ""}
      </p>
      <ul className="pc-list">
        {c.moved.slice(0, 3).map((m) => (
          <li key={m.label}>
            <span>{m.label}</span>
            <span>
              {formatCentsTidy(m.before_cents)} → <strong>{formatCentsTidy(m.after_cents)}</strong>
            </span>
          </li>
        ))}
      </ul>
    </Card>
  );
}
