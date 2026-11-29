import "../auth/auth.css";

import { Button, Card, List, ListRow } from "@stackd/ui";
import { useEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { ScreenHeader } from "../../app/layout/ScreenHeader.tsx";
import { useDb } from "../../data/DbProvider.tsx";
import { type Account, ignoreClosed } from "../../data/db.ts";
import { APP_NAME } from "../../lib/brand.ts";
import { FIRST_LOOK_SEEN } from "../firstlook/seen.ts";
import {
  attachAccounts,
  finishLink,
  isFailure,
  type LinkedAccount,
  type LinkedConnection,
  linkErrorText,
} from "./linking.ts";
import { describeReport, syncAll } from "./sync.ts";

type Outcome =
  | { kind: "working" }
  | { kind: "cancelled" }
  | { kind: "already"; names: string[] }
  | { kind: "error"; text: string }
  | {
      kind: "linked";
      connections: LinkedConnection[];
      used: Account[];
      skipped: LinkedAccount[];
      already: string[]; // banks in this trip that were linked before, so not linked again
      failed: string[]; // banks whose accounts couldn't be read: not linked, link again
      pulled: string | null; // null while the first sync runs
    };

const TYPE_NAMES: Record<string, string> = {
  checking: "Checking",
  savings: "Savings",
  credit_card: "Credit card",
};

function joinNames(names: string[]): string {
  return names.join(" and ");
}

/** The lines worth keeping when the link page hands over to First look. */
function linkNotes(already: string[], failed: string[], skipped: LinkedAccount[]): string[] {
  const notes: string[] = [];
  if (already.length > 0)
    notes.push(`${joinNames(already)} ${already.length === 1 ? "was" : "were"} linked already.`);
  if (failed.length > 0)
    notes.push(
      `${joinNames(failed)} couldn't be read just now. Try linking ${failed.length === 1 ? "it" : "them"} again.`,
    );
  if (skipped.length > 0)
    notes.push(
      `${skipped.length} ${skipped.length === 1 ? "account" : "accounts"} not shown. ${APP_NAME} reads checking, savings and cards.`,
    );
  return notes;
}

/** /me/linking/done: where the provider's page sends the browser back (chunk 3.2). */
export function LinkDone() {
  const { db } = useDb();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const sessionId = params.get("session") ?? "";
  const [outcome, setOutcome] = useState<Outcome>({ kind: "working" });
  const asked = useRef(false);

  useEffect(() => {
    if (asked.current) return;
    asked.current = true;
    if (!sessionId) {
      setOutcome({ kind: "error", text: linkErrorText("not_found") });
      return;
    }
    void (async () => {
      const result = await finishLink(sessionId);
      if (isFailure(result)) {
        setOutcome({ kind: "error", text: linkErrorText(result.code) });
        return;
      }
      const already = result.already_linked ?? [];
      const failed = result.failed ?? [];
      if (result.status === "already_linked") {
        setOutcome({ kind: "already", names: already });
        return;
      }
      if (result.status !== "linked") {
        setOutcome({ kind: "cancelled" });
        return;
      }
      const { used, skipped } = await attachAccounts(db, result.connections);
      setOutcome({
        kind: "linked",
        connections: result.connections,
        used,
        skipped,
        already,
        failed,
        pulled: null,
      });
      // The first pull: history arrives with the link, so the numbers fill in right away.
      const { report } = await syncAll(db, result.connections);
      // The first link ever opens First look once (owner, November 29, 2026); later links,
      // Sign in again and added accounts keep this page.
      const seen = await db.settings.get(FIRST_LOOK_SEEN);
      if (!seen) {
        const notes = linkNotes(already, failed, skipped);
        navigate("/first-look", {
          replace: true,
          state: {
            banks: joinNames(result.connections.map((c) => c.institution_name)),
            notes,
            skipped: skipped.map((a) => a.name),
          },
        });
        return;
      }
      setOutcome({
        kind: "linked",
        connections: result.connections,
        used,
        skipped,
        already,
        failed,
        pulled: describeReport(report)
          ? `Transactions: ${describeReport(report)}. They now show in Money in & out. Next 30 days uses them too.`
          : report.adopted > 0
            ? "Your history was already here. Up to date."
            : "Transactions: nothing yet. They show here once your bank sends them.",
      });
      // Signing out (or leaving) mid-pull closes the database; the next open pulls again.
    })().catch(ignoreClosed);
  }, [db, sessionId, navigate]);

  return (
    <>
      <ScreenHeader title="Linking" back="/me/linking" actions={null} />
      {outcome.kind === "working" ? (
        <p role="status">Finishing up with your bank…</p>
      ) : outcome.kind === "cancelled" ? (
        <Card as="div" role="status">
          <p>Nothing was linked. Try again any time. Or keep uploading statements.</p>
        </Card>
      ) : outcome.kind === "already" ? (
        <Card as="div" role="status">
          <p>
            {joinNames(outcome.names)} {outcome.names.length === 1 ? "is" : "are"} already linked.
            Nothing new was added. If it stopped updating, tap Sign in again.
          </p>
        </Card>
      ) : outcome.kind === "error" ? (
        <p className="auth__error" role="alert">
          {outcome.text}
        </p>
      ) : (
        <>
          <p role="status">
            {outcome.connections.map((c) => c.institution_name).join(" and ")}{" "}
            {outcome.connections.length === 1 ? "is" : "are"} linked.
          </p>
          {outcome.pulled === null ? (
            <Card as="div" className="link-steps">
              <p className="link-steps__title">Reading your year</p>
              <ul className="link-steps__list">
                <li className="link-steps__done">
                  {outcome.used.length} {outcome.used.length === 1 ? "account" : "accounts"}
                </li>
                <li className="link-steps__now" aria-current="step">
                  Transactions and card details
                </li>
                <li>Bills, subscriptions and your next 30 days</li>
              </ul>
              <p className="auth__hint">Read-only. {APP_NAME} can never move money.</p>
            </Card>
          ) : (
            <p className="auth__hint" role="status">
              {outcome.pulled}
            </p>
          )}
          <section aria-labelledby="linked-h">
            <h2 className="section-title" id="linked-h">
              Accounts on this device
            </h2>
            <List card>
              {outcome.used.map((a) => (
                <ListRow
                  key={a.id}
                  label={a.last4 ? `${a.label} ••${a.last4}` : a.label}
                  sublabel={TYPE_NAMES[a.type] ?? a.type}
                />
              ))}
            </List>
          </section>
          {outcome.already.length > 0 ? (
            <p className="auth__hint">
              {joinNames(outcome.already)} {outcome.already.length === 1 ? "was" : "were"} linked
              already. {outcome.already.length === 1 ? "It wasn't" : "They weren't"} added again.
            </p>
          ) : null}
          {outcome.failed.length > 0 ? (
            <p className="auth__hint">
              {joinNames(outcome.failed)} couldn't be read just now.{" "}
              {outcome.failed.length === 1 ? "It wasn't" : "They weren't"} linked. Try linking{" "}
              {outcome.failed.length === 1 ? "it" : "them"} again.
            </p>
          ) : null}
          {/* Counted, with the names one tap away (November 29, 2026), as on First look. */}
          {outcome.skipped.length > 0 ? (
            <>
              <p className="auth__hint">
                {outcome.skipped.length} {outcome.skipped.length === 1 ? "account" : "accounts"} not
                shown. {APP_NAME} reads checking, savings and cards.
              </p>
              <details className="auth__hint">
                <summary>See which</summary>
                <ul>
                  {outcome.skipped.map((a) => (
                    <li key={a.account_id}>{a.name}</li>
                  ))}
                </ul>
              </details>
            </>
          ) : null}
        </>
      )}
      {outcome.kind !== "working" ? (
        <Button block onClick={() => navigate("/me/linking")}>
          Done
        </Button>
      ) : null}
    </>
  );
}
