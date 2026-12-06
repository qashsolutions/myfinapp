import "../auth/auth.css";

import { Button, Card, Sheet, Toggle } from "@stackd/ui";
import { useLiveQuery } from "dexie-react-hooks";
import { useState } from "react";
import { useNavigate } from "react-router";
import { ScreenHeader } from "../../app/layout/ScreenHeader.tsx";
import { Word } from "../../app/layout/Word.tsx";
import { useDb } from "../../data/DbProvider.tsx";
import { shortDate, shortTime } from "../../lib/dates.ts";
import { formatDate } from "../../lib/format.ts";
import { useBilling } from "../billing/billing.ts";
import { useEntitlements } from "../billing/entitlements.ts";
import { PlanLimit } from "../billing/PlanLimit.tsx";
import { accountLabel } from "../entries/useEntries.ts";
import { useStepUp } from "../security/StepUpPrompt.tsx";
import { AgreedSheet, LinkConsentSheet } from "./LinkConsentSheet.tsx";
import {
  disconnect,
  dismissNewAccounts,
  fetchAgreed,
  fetchLinkConsent,
  isFailure,
  type LinkConsent,
  linkErrorText,
  renewConnection,
  startAddAccounts,
  startLink,
  startRelink,
  useLinking,
} from "./linking.ts";
import { AUTO_REFRESH_SETTING, bringHere, describeReport, syncConnection } from "./sync.ts";

/**
 * Me → Linked banks & cards (Phase 3, chunk 3.2; docs/spec.md "Bank linking", no mockup):
 * what linking reads and never reads, the connections with one-tap Disconnect, and Connect,
 * which runs the passkey check and then sends the browser to the provider's own page.
 */
export function LinkedAccounts() {
  const { db } = useDb();
  const stepUp = useStepUp();
  const navigate = useNavigate();
  const { status, error, refresh } = useLinking();
  // Which button is working (fix list item 5, November 29, 2026): only that one says so.
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [leaving, setLeaving] = useState<{ id: string; name: string } | null>(null);
  // The permission's words before linking or renewing a bank (December 6, 2026).
  const [terms, setTerms] = useState<{
    consent: LinkConsent;
    renew?: { id: string; name: string };
  } | null>(null);
  const [agreedFor, setAgreedFor] = useState<{
    name: string;
    lines: string[] | null;
    on: string | null;
  } | null>(null);
  const accounts = useLiveQuery(() => db.accounts.toArray(), [db]) ?? [];
  const auto = useLiveQuery(
    async () => (await db.settings.get(AUTO_REFRESH_SETTING))?.value !== false,
    [db],
  );
  const plan = useEntitlements().entitlements.plan;

  const connections = status?.connections ?? [];
  const cap = status?.max_connections;
  const full = cap !== null && cap !== undefined && connections.length >= cap;
  // Invariant 99: a trial links one bank, which goes when it ends unless a plan is picked.
  const onTrial = useEntitlements().entitlements.access?.state === "trial";
  // A cancelled plan still links until it ends; the banks go then (R4-3, November 29, 2026).
  const { billing } = useBilling();
  const endsOn = billing?.cancel_at_period_end && billing.renews_at ? billing.renews_at : null;

  async function connect() {
    setNote(null);
    setBusy("connect");
    const consent = await fetchLinkConsent();
    setBusy(null);
    if (isFailure(consent)) setNote(linkErrorText(consent.code));
    else setTerms({ consent });
  }

  async function keepReading(id: string, name: string) {
    setNote(null);
    setBusy(`renew:${id}`);
    const consent = await fetchLinkConsent(id);
    setBusy(null);
    if (isFailure(consent)) setNote(linkErrorText(consent.code));
    else setTerms({ consent, renew: { id, name } });
  }

  async function agree(consent: LinkConsent) {
    const renewing = terms?.renew;
    if (renewing) {
      setBusy("terms");
      const failure = await renewConnection(renewing.id, consent);
      setBusy(null);
      setTerms(null);
      await refresh();
      setNote(
        failure ? linkErrorText(failure.code) : `${renewing.name}: reading for another year.`,
      );
      return;
    }
    setTerms(null);
    if (!(await stepUp.confirm("Linking a bank or card"))) return;
    setBusy("connect");
    const failure = await startLink(consent);
    setBusy(null);
    if (failure) setNote(linkErrorText(failure.code));
  }

  async function showAgreed(id: string, name: string) {
    setNote(null);
    const out = await fetchAgreed(id);
    if (isFailure(out)) {
      setNote(linkErrorText(out.code));
      return;
    }
    setAgreedFor({
      name,
      lines: out ? out.lines : null,
      on: out ? formatDate(out.agreed_at) : null,
    });
  }

  async function refreshOne(id: string) {
    setNote(null);
    setBusy(`sync:${id}`);
    const report = await syncConnection(db, id);
    setBusy(null);
    await refresh();
    if ("code" in report) {
      setNote(linkErrorText(report.code));
      return;
    }
    const changed = describeReport(report);
    setNote(changed ? `${changed}.` : "Up to date.");
  }

  async function bring(id: string, name: string) {
    setNote(null);
    setBusy(`bring:${id}`);
    const out = await bringHere(db, id);
    setBusy(null);
    await refresh();
    if ("code" in out) {
      setNote(linkErrorText(out.code));
      return;
    }
    setNote(
      `${name} is here. ${out.accounts} ${out.accounts === 1 ? "account" : "accounts"} · ${out.added} entries.`,
    );
  }

  async function signInAgain(id: string) {
    setNote(null);
    setBusy(`relink:${id}`);
    const failure = await startRelink(id);
    setBusy(null);
    if (failure) setNote(linkErrorText(failure.code));
  }

  async function addAccounts(id: string) {
    setNote(null);
    if (!(await stepUp.confirm("Sharing more accounts"))) return;
    setBusy(`add:${id}`);
    const failure = await startAddAccounts(id);
    setBusy(null);
    if (failure) setNote(linkErrorText(failure.code));
  }

  async function notNow(id: string) {
    setNote(null);
    setBusy(`notnow:${id}`);
    const failure = await dismissNewAccounts(id);
    setBusy(null);
    if (failure && failure.status !== 404) setNote(linkErrorText(failure.code));
    await refresh();
  }

  async function confirmDisconnect() {
    if (!leaving) return;
    setBusy("disconnect");
    const failure = await disconnect(db, leaving.id);
    setBusy(null);
    if (failure) {
      setNote(linkErrorText(failure.code));
      return;
    }
    setNote(`${leaving.name} is disconnected. Its accounts and entries stay on this device.`);
    setLeaving(null);
    await refresh();
  }

  return (
    <>
      <ScreenHeader title="Linked banks & cards" back="/me/data" actions={null} />
      <Card as="section" aria-labelledby="link-what-h">
        <h2 className="sk-card__title" id="link-what-h">
          Read-only, and only if you want it
        </h2>
        <ul className="terms__list">
          <li>
            Reads your transactions. For cards: statement balance, due date and minimum. Also the
            credit limit and APR.
          </li>
          <li>It can never move money.</li>
          <li>We never see bank passwords or account numbers.</li>
          <li>
            You sign in on your bank's own page. It opens through our provider, Plaid. You pick each
            account.
          </li>
          <li>
            This device gets only the last 4 digits. We never keep account numbers or transactions.
          </li>
          <li>Statement upload still works for every account.</li>
        </ul>
      </Card>

      {error ? (
        <p className="auth__error" role="alert">
          {linkErrorText(error.code)}
        </p>
      ) : null}

      {status && !status.available ? (
        <Card as="div">
          <p>Linking isn't switched on yet. Statement upload works for every account meanwhile.</p>
        </Card>
      ) : null}
      {status?.available && cap === 0 ? (
        <PlanLimit>
          Your plan: {PLAN_NAMES[plan] ?? plan}. Linking banks and cards needs Connected. That's up
          to 3 connections.
        </PlanLimit>
      ) : null}

      {connections
        .filter((c) => c.new_accounts)
        .map((c) => (
          <Card
            as="div"
            key={`new-${c.id}`}
            role="group"
            aria-label={`New accounts at ${c.institution_name}`}
          >
            <Word>Found</Word>
            <p>New accounts at {c.institution_name}. Pick which ones Qash can read.</p>
            <span className="link-actions">
              <Button size="sm" onClick={() => addAccounts(c.id)} disabled={busy !== null}>
                {busy === `add:${c.id}` ? "Opening…" : "Add them"}
              </Button>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => notNow(c.id)}
                disabled={busy !== null}
              >
                Not now
              </Button>
            </span>
          </Card>
        ))}

      {connections.length > 0 ? (
        <section aria-labelledby="link-list-h">
          <h2 className="section-title" id="link-list-h">
            Connected
          </h2>
          {endsOn ? (
            <p className="auth__hint" role="note">
              Your plan ends {formatDate(endsOn)}. Banks disconnect then.
            </p>
          ) : null}
          <div className="link-banks">
            {connections.map((c) => {
              const here = accounts.filter((a) => a.linked?.connection_id === c.id);
              // Not read while the plan doesn't link: kept for a return, never refreshed.
              const paused = cap === 0;
              const missing = !paused && !c.expired && here.length === 0 && c.status === "ok";
              const state = paused
                ? {
                    word: "Paused",
                    line: `${PLAN_NAMES[plan] ?? "Your plan"} doesn't read banks. Entries stay.`,
                  }
                : c.expired
                  ? { word: "Renew", line: "Your year ended. Reading stopped. Entries stay." }
                  : c.renew_due && c.renew_by
                    ? { word: "Renew", line: `Reading stops ${formatDate(c.renew_by)}.` }
                    : missing
                      ? { word: "Bring", line: "Not on this device yet." }
                      : connectionState(c);
              const stopped = paused || c.expired;
              return (
                <Card as="div" key={c.id} role="group" aria-label={c.institution_name}>
                  {state.word ? <Word>{state.word}</Word> : null}
                  <p className="link-bank__name">{c.institution_name}</p>
                  <p className="link-bank__state">{state.line}</p>
                  {!paused && c.authorized_at && c.renew_by ? (
                    <p className="link-bank__term">
                      Linked {formatDate(c.authorized_at)} · Renews {formatDate(c.renew_by)}
                    </p>
                  ) : null}
                  {here.length > 0 ? (
                    <ul className="link-bank__accounts" aria-label="Accounts">
                      {here.map((a) => (
                        <li key={a.id}>{accountLabel(a)}</li>
                      ))}
                    </ul>
                  ) : null}
                  <span className="link-actions">
                    {!paused && (c.expired || c.renew_due) && c.status !== "revoked" ? (
                      <Button
                        size="sm"
                        onClick={() => keepReading(c.id, c.institution_name)}
                        disabled={busy !== null}
                      >
                        {busy === `renew:${c.id}` ? "Opening…" : "Keep reading"}
                      </Button>
                    ) : null}
                    {missing ? (
                      <Button
                        size="sm"
                        onClick={() => bring(c.id, c.institution_name)}
                        disabled={busy !== null}
                      >
                        {busy === `bring:${c.id}` ? "Bringing…" : "Bring it here"}
                      </Button>
                    ) : null}
                    {paused ? (
                      <Button size="sm" onClick={() => navigate("/me/plan")}>
                        Turn on Connected
                      </Button>
                    ) : null}
                    {!stopped && !missing && c.status === "ok" ? (
                      <Button size="sm" onClick={() => refreshOne(c.id)} disabled={busy !== null}>
                        {busy === `sync:${c.id}` ? "Refreshing…" : "Refresh now"}
                      </Button>
                    ) : null}
                    {/* More accounts or cards at this bank, any time (December 6, 2026): Plaid's
                        account picker on the same connection, no second fee. */}
                    {!stopped && c.status === "ok" && !c.new_accounts ? (
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => addAccounts(c.id)}
                        disabled={busy !== null}
                      >
                        {busy === `add:${c.id}` ? "Opening…" : "Choose accounts"}
                      </Button>
                    ) : null}
                    {c.status === "login_required" ? (
                      <Button size="sm" onClick={() => signInAgain(c.id)} disabled={busy !== null}>
                        {busy === `relink:${c.id}` ? "Opening…" : "Sign in again"}
                      </Button>
                    ) : null}
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => showAgreed(c.id, c.institution_name)}
                    >
                      What you agreed to
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => setLeaving({ id: c.id, name: c.institution_name })}
                    >
                      Disconnect
                    </Button>
                  </span>
                </Card>
              );
            })}
          </div>
          {cap !== 0 ? (
            <Toggle
              className="link-sync"
              checked={auto !== false}
              label="Refresh automatically"
              description="When you open Qash, then every 15 minutes. Off: only Refresh now."
              onChange={(on) =>
                void db.settings.put({
                  key: AUTO_REFRESH_SETTING,
                  value: on,
                  updated_at: new Date().toISOString(),
                })
              }
            />
          ) : null}
        </section>
      ) : null}

      {status?.available && cap !== 0 ? (
        <>
          <Button block onClick={connect} disabled={busy !== null || full}>
            {busy === "connect" ? "Opening…" : "Connect a bank or card"}
          </Button>
          <p className="auth__fineprint">
            {onTrial
              ? full
                ? `Your trial links ${cap} bank. Pick Connected to link more. Or disconnect this one to link another.`
                : `Your trial links ${cap} bank. Pick a plan to keep it. Otherwise it's disconnected when the trial ends.`
              : full
                ? `Your plan includes ${cap} connection${cap === 1 ? "" : "s"}. Disconnect one to add another.`
                : connections.some((c) => c.status === "login_required")
                  ? "Updates pause until you sign in again."
                  : auto === false
                    ? "Linked accounts update when you tap Refresh now."
                    : "Linked accounts update when you open the app. They update again every 15 minutes while open."}
          </p>
          <p className="auth__fineprint">
            We ask each year before reading on. Stop any time at my.plaid.com.
          </p>
        </>
      ) : null}
      {/* Where the tap was (#17, November 29, 2026): under the buttons, never at the top. */}
      {note ? (
        <p className="auth__hint" role="status">
          {note}
        </p>
      ) : null}

      <LinkConsentSheet
        consent={terms?.consent ?? null}
        title={terms?.renew ? `Keep reading ${terms.renew.name}?` : "Before you link"}
        action={terms?.renew ? "Keep reading for a year" : "Continue to your bank"}
        busy={busy === "terms"}
        onAgree={(consent) => void agree(consent)}
        onClose={() => setTerms(null)}
      />
      <AgreedSheet
        name={agreedFor?.name ?? null}
        lines={agreedFor?.lines ?? null}
        agreedOn={agreedFor?.on ?? null}
        onClose={() => setAgreedFor(null)}
      />

      <Sheet
        open={leaving !== null}
        onClose={() => setLeaving(null)}
        title={`Disconnect ${leaving?.name ?? ""}?`}
      >
        <p>
          We'll end Plaid's access and delete our copy. Your accounts and entries stay on this
          device. You can still upload statements.
        </p>
        <Button block onClick={confirmDisconnect} disabled={busy !== null}>
          {busy === "disconnect" ? "Disconnecting…" : "Disconnect"}
        </Button>
        <Button block variant="secondary" onClick={() => setLeaving(null)}>
          Keep it
        </Button>
      </Sheet>
    </>
  );
}

const PLAN_NAMES: Record<string, string> = {
  free: "Free",
  private: "Private",
  connected: "Connected",
  founding: "Founding member",
};

function connectionState(c: {
  status: string;
  created_at: string;
  last_synced_at?: string | null;
}): { word: string | null; line: string } {
  if (c.status === "login_required")
    return { word: "Sign in", line: "Your bank asks you to sign in again." };
  if (c.status === "revoked")
    return { word: "Review", line: "The bank ended access. Disconnect, then link again." };
  if (c.last_synced_at)
    return {
      word: null,
      line: `Last refreshed ${shortDate(c.last_synced_at)}, ${shortTime(c.last_synced_at)}`,
    };
  return { word: null, line: `Linked ${formatDate(c.created_at)}` };
}
