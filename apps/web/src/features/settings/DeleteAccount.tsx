import "../auth/auth.css";
import { forgetCurrent } from "../../lib/keptAccount.ts";
import "../billing/billing.css";

import { Button, Card } from "@stackd/ui";
import { useEffect, useId, useState } from "react";
import { useNavigate } from "react-router";
import { ScreenHeader } from "../../app/layout/ScreenHeader.tsx";
import { api, failureOf } from "../../data/api.ts";
import { useDb } from "../../data/DbProvider.tsx";
import { closeDb, deleteDb } from "../../data/db.ts";
import { formatCents, formatDate } from "../../lib/format.ts";
import { biometricName } from "../../lib/platform.ts";
import { useSession } from "../auth/useSession.tsx";
import { type Credit, fetchCredit, isFailure } from "../billing/billing.ts";
import { useStepUp } from "../security/StepUpPrompt.tsx";
import { ExportData } from "./ExportData.tsx";

/** Everything the app keeps in the browser besides the database. */
export function clearLocalPreferences(): void {
  try {
    for (const key of Object.keys(localStorage))
      if (key.startsWith("stackd.")) localStorage.removeItem(key);
  } catch {
    // storage unavailable: nothing to clear
  }
}

/**
 * Delete account (mockup F6Delete), two taps from Me: what goes, the refund, export first, a
 * box to tick (owner, October 17, 2026: clearer than typing a word), a passkey check, then the
 * server soft-deletes and this device wipes its copy.
 */
export function DeleteAccount() {
  const navigate = useNavigate();
  const session = useSession();
  const stepUp = useStepUp();
  useDb(); // the screen only renders with the device database open
  const [agreed, setAgreed] = useState(false);
  const agreeId = useId();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const ready = agreed;
  // Shown before anyone deletes (owner decision, October 17, 2026): what comes back to the card.
  const [refund, setRefund] = useState<number | "unknown" | null>(null);
  const [detail, setDetail] = useState<Credit | null>(null);
  const [checked, setChecked] = useState(false);
  useEffect(() => {
    let live = true;
    void fetchCredit().then((r) => {
      if (!live) return;
      setChecked(true);
      setRefund(isFailure(r) ? "unknown" : r.refund_if_deleted_cents);
      if (!isFailure(r)) setDetail(r);
    });
    return () => {
      live = false;
    };
  }, []);

  async function deleteForever() {
    if (!ready) return;
    setError(null);
    if (!(await stepUp.confirm("Deleting your account"))) return;
    setBusy(true);
    try {
      const r = await api.POST("/api/account/delete", { body: { confirm: "DELETE" } });
      const failure = failureOf(r);
      if (failure) {
        setError(
          failure.status === 0
            ? "You're offline. Try again when connected."
            : "Couldn't delete right now. Try again.",
        );
        return;
      }
      const userId = session.info?.user?.id;
      // Leave first: /deleted has no guard, so the sign-out below cannot redirect it, and the
      // wipe below closes the database this screen's tree depends on.
      navigate("/deleted", { replace: true });
      clearLocalPreferences();
      if (userId) {
        forgetCurrent(userId);
        closeDb(userId);
        await deleteDb(userId);
      }
      await session.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <ScreenHeader title="Delete account" actions={null} back="/me" />
      <p className="auth__label">This permanently deletes:</p>
      <Card as="section" aria-label="What is deleted">
        <ul className="auth__points auth__points--bulleted">
          <li>Your account, passkeys and plan</li>
          <li>Everything on this device: transactions, jars, receipts</li>
          <li>Your encrypted backup</li>
          <li>Group memberships (you'll show as "Former member")</li>
          <li>Linked banks and cards, disconnected at Plaid</li>
        </ul>
      </Card>
      <p className="auth__hint">
        Other devices erase their copy on next open. A paid plan ends now. No more charges.
      </p>
      {/* Said while Stripe is asked, so the refund never appears late (R4-6, November 29, 2026). */}
      {checked ? null : (
        <p className="auth__hint" role="status">
          Checking for a refund…
        </p>
      )}
      {refund === null || refund === 0 ? null : (
        <Card as="section" aria-label="Your refund">
          <p className="sk-card__eyebrow">Your refund</p>
          {refund === "unknown" ? (
            <p role="status">
              Your plan's months after this one come back. They go back to your card. We can't work
              out the amount right now.
            </p>
          ) : detail ? (
            <RefundLines refund={refund} detail={detail} />
          ) : null}
        </Card>
      )}
      <ExportData label="Download my data first" />
      <label className="consent__agree" htmlFor={agreeId}>
        <input
          id={agreeId}
          type="checkbox"
          checked={agreed}
          onChange={(e) => setAgreed(e.target.checked)}
        />
        <span>I understand: this deletes my account for good.</span>
      </label>
      {error ? (
        <p className="auth__error" role="alert">
          {error}
        </p>
      ) : null}
      <Button block variant="danger" onClick={deleteForever} disabled={!ready || busy}>
        Delete forever
      </Button>
      <p className="auth__fineprint">
        You'll confirm with {biometricName()} next. Deletion finishes within 30 days.
      </p>
    </>
  );
}

/**
 * What the refund is made of, said only where it is true (invariant 61, October 29, 2026): a
 * first bank payment still clearing comes back whole with no fee and no month kept, so its
 * card says only that; the others name the account, the fee only when one comes off, and the
 * month kept with what comes back after it.
 */
function RefundLines({ refund, detail }: { refund: number; detail: Credit }) {
  const timing = "Stripe sends it at once. It usually shows in 5 to 10 days.";
  if (detail.refund_kind === "clearing") {
    return (
      <>
        <p className="sk-card__hero" role="status">
          {formatCents(refund)}
        </p>
        <p>
          <strong>All of it, once your bank payment clears.</strong>
        </p>
        <p className="auth__hint">The plan never started. So no month is kept, and no fee.</p>
        <p className="auth__hint">
          It goes to the bank account you used. It shows 5 to 10 days after clearing.
        </p>
      </>
    );
  }
  const bank = detail.refund_fee_method === "bank";
  const to = bank ? "bank account" : "card";
  const feeTaken = detail.refund_before_fee_cents > refund;
  const kept = detail.kept_until
    ? `This month is kept, through ${formatDate(detail.kept_until)}.`
    : "";
  const after =
    detail.refund_kind === "credit"
      ? "You get back the credit on your account."
      : detail.refund_kind === "founding"
        ? "Unused Founding time comes back. You get its share of what you paid."
        : detail.refund_kind === "unused"
          ? "Months used cost the monthly price. This month counts as used. The rest comes back, plus any account credit."
          : "The rest of what you paid comes back. Any credit on your account comes back too.";
  const fee = !feeTaken
    ? ""
    : bank
      ? `Stripe keeps its fee: ${(detail.refund_bank_fee_bps ?? 80) / 100}%, at most ${formatCents(detail.refund_bank_fee_cap_cents ?? 500)}. It comes off the refund.`
      : `Stripe keeps its fee: ${detail.refund_fee_bps / 100}% + ${detail.refund_fee_fixed_cents}¢. It comes off the refund.`;
  return (
    <>
      <p className="sk-card__hero" role="status">
        {formatCents(refund)}
      </p>
      <p>
        <strong>
          {detail.refund_kind === "credit"
            ? `Your credit goes back to your ${to}.`
            : `Back to your ${to}, not as credit.`}
        </strong>
      </p>
      {feeTaken ? (
        <p>
          {formatCents(detail.refund_before_fee_cents)}{" "}
          {detail.refund_kind === "credit" ? "credit" : "unused"} −{" "}
          {formatCents(detail.refund_before_fee_cents - refund)} Stripe {bank ? "bank" : "card"} fee
          = {formatCents(refund)}
        </p>
      ) : null}
      {kept ? <p className="auth__hint">{kept}</p> : null}
      <p className="auth__hint">{after}</p>
      {fee ? <p className="auth__hint">{fee}</p> : null}
      <p className="auth__hint">{timing}</p>
    </>
  );
}
