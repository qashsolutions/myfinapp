import { Button, Card } from "@stackd/ui";
import { useId, useState } from "react";
import { Word } from "../../app/layout/Word.tsx";
import { failureText } from "../../data/api.ts";
import { ConsentPoints } from "./ConsentPoints.tsx";
import { useEntitlements } from "./entitlements.ts";
import { claimPass, type MyPass } from "./testerPass.ts";

/**
 * A tester pass waiting for this inbox (invariant 128): the server's agreement, a box to tick,
 * then Start. Never a dead button: Start without the tick says what's missing.
 */
export function TesterPassOffer({ pass, onStarted }: { pass: MyPass; onStarted: () => void }) {
  const { refresh } = useEntitlements();
  const boxId = useId();
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  if (pass.state !== "waiting" || !pass.consent) return null;
  const consent = pass.consent;

  async function start() {
    if (!agreed) {
      setNote("Tick the box to start.");
      document.getElementById(boxId)?.focus();
      return;
    }
    setBusy(true);
    setNote(null);
    const failure = await claimPass(consent);
    if (failure) {
      setBusy(false);
      setNote(failureText(failure, "Couldn't start your pass. Try again."));
      return;
    }
    await refresh();
    onStarted();
  }

  return (
    <Card as="section" aria-label="Tester pass" className="tester-pass">
      <p className="sk-card__eyebrow">You're invited</p>
      <Word>Tester</Word>
      <p>Connected free for {pass.days} days.</p>
      <div className="consent">
        <ConsentPoints consent={consent} />
        <label className="consent__agree" htmlFor={boxId}>
          <input
            id={boxId}
            type="checkbox"
            checked={agreed}
            onChange={(e) => {
              setAgreed(e.target.checked);
              setNote(null);
            }}
          />
          <span>{consent.agreement}</span>
        </label>
        {note ? (
          <p className="auth__note" role="alert">
            {note}
          </p>
        ) : null}
        <Button block disabled={busy} onClick={() => void start()}>
          Start my tester pass
        </Button>
      </div>
    </Card>
  );
}
