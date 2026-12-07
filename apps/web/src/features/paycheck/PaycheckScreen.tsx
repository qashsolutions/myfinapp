import "./paycheck.css";
import { Button, Card } from "@stackd/ui";
import { useState } from "react";
import { useNavigate } from "react-router";
import { ScreenHeader } from "../../app/layout/ScreenHeader.tsx";
import { Word } from "../../app/layout/Word.tsx";
import { formatCents, formatDate, todayIso } from "../../lib/format.ts";
import { ChoiceChips } from "../goals/CustomValueSheet.tsx";
import { grossFrom } from "./grossOf.ts";
import { PaycheckBars } from "./PaycheckBars.tsx";
import { keyed, nextLine, paycheckAmount, paycheckLine } from "./paycheckLines.ts";
import { AskCard, BreakdownCard, MovedCard, StartStubCard } from "./StubCards.tsx";
import { TogetherCards, usePartnerPaycheck } from "./Together.tsx";
import { paycheckWord, usePaychecks } from "./usePaycheck.ts";
import { useStubView } from "./useStubView.ts";
import { useYear } from "./useYear.ts";
import { WorthKnowing, YearCard } from "./YearCards.tsx";

/**
 * Paycheck (owner, December 7, 2026; spec "Paycheck"): what landed, the next payday, and every
 * paycheck found in the bank, newest first. Read from the entries on this device only.
 */
export function PaycheckScreen() {
  const today = todayIso();
  const all = usePaychecks(today);
  const [picked, setPicked] = useState<string | null>(null);
  const partner = usePartnerPaycheck();
  const [view, setView] = useState<"me" | "together">("me");
  const together = !!partner && view === "together";
  const p =
    all === undefined ? undefined : (all.find((x) => x.employer_key === picked) ?? all[0] ?? null);
  const stubs = useStubView(p);
  const year = useYear(p, stubs ? stubs.latest : undefined, today);
  const navigate = useNavigate();
  return (
    <>
      <ScreenHeader title="Paycheck" actions={null} />
      <div className="pc">
        {partner ? (
          <ChoiceChips
            name="paycheck-view"
            options={[
              ["me", "Me"],
              ["together", "Together"],
            ]}
            value={view}
            onPick={(v) => setView(v === "together" ? "together" : "me")}
          />
        ) : null}
        {together && partner ? (
          <TogetherCards mine={all ?? []} partner={partner} />
        ) : p === undefined ? null : p === null ? (
          <Card as="div" role="group" aria-label="Your paycheck">
            <Word>Start</Word>
            <p className="sk-card__hero sk-card__hero--empty">No paycheck yet</p>
            <p>Link your bank or add your pay.</p>
            <Button onClick={() => navigate("/budget")}>Add your pay</Button>
          </Card>
        ) : (
          <>
            {all && all.length > 1 ? (
              <ChoiceChips
                name="paycheck-employer"
                options={all.map((x) => [x.employer_key, x.employer ?? "Your pay"])}
                value={p.employer_key}
                onPick={setPicked}
              />
            ) : null}
            <Card as="div" role="group" aria-label="Your paycheck">
              <Word>{paycheckWord(p)}</Word>
              {paycheckAmount(p) !== null ? (
                <p className="sk-card__hero">
                  {formatCents(paycheckAmount(p) ?? 0)}{" "}
                  <span className="sk-card__hero-unit">
                    {p.source === "bank" ? "last paycheck" : "each paycheck"}
                  </span>
                </p>
              ) : null}
              <p>{paycheckLine(p)}</p>
              {nextLine(p) ? <p className="pc-line">{nextLine(p)}</p> : null}
              {p.source === "budget" ? (
                <p className="pc-line">From your Budget. Link a bank to see each one.</p>
              ) : null}
            </Card>
            {stubs?.ask ? <AskCard p={p} /> : null}
            {stubs ? (
              stubs.latest ? (
                <BreakdownCard p={p} view={stubs} />
              ) : (
                <StartStubCard employer={p.employer_key} />
              )
            ) : null}
            {stubs ? <MovedCard view={stubs} /> : null}
            {p.summary && p.summary.recent.length > 0 ? (
              <Card as="div" role="group" aria-label="Every paycheck">
                <p className="sk-card__eyebrow">Every paycheck</p>
                <PaycheckBars
                  rows={p.summary.recent}
                  tall
                  grossOf={stubs ? grossFrom(stubs.stubs) : undefined}
                />
                {p.summary.usual_cents !== null ? (
                  <p className="pc-line">Usual: {formatCents(p.summary.usual_cents)}</p>
                ) : null}
                <ul className="pc-list">
                  {keyed(p.summary.recent)
                    .reverse()
                    .map(({ row: r, key }) => (
                      <li key={key}>
                        <span>{formatDate(r.date)}</span>
                        <strong>{formatCents(r.amount_cents)}</strong>
                      </li>
                    ))}
                </ul>
              </Card>
            ) : null}
            {year ? <YearCard year={year} /> : null}
            {year ? <WorthKnowing year={year} /> : null}
          </>
        )}
      </div>
    </>
  );
}
