import "../entries/entries.css";
import "./settings.css";

import { Button, ListRow, Sheet } from "@stackd/ui";
import { useId, useState } from "react";
import { api, failureOf, failureText } from "../../data/api.ts";
import { lastScreen } from "../../lib/lastScreen.ts";

const TEXT_MAX = 1000;

/**
 * Me → Help → Send feedback (owner decision, December 1, 2026; invariant 129): the person's own
 * words go to the Qash team by email with the screen they were on. Nothing else is sent, and
 * the server keeps nothing. Never a dead button: Send with nothing typed says so.
 */
export function SendFeedback() {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  async function send() {
    if (!text.trim()) {
      setNote("Write a few words first.");
      document.getElementById(id)?.focus();
      return;
    }
    setBusy(true);
    setNote(null);
    const r = await api.POST("/api/feedback", {
      body: { text: text.trim(), screen: lastScreen() },
    });
    setBusy(false);
    const failure = failureOf(r);
    if (failure) {
      setNote(
        failure.code === "feedback_unavailable"
          ? "Feedback is off right now. Email support@qash.solutions."
          : failure.status === 429
            ? "That's plenty for now. Try again in an hour."
            : failureText(failure, "Couldn't send. Try again."),
      );
      return;
    }
    setText("");
    setSent(true);
  }

  function close() {
    setOpen(false);
    setSent(false);
    setNote(null);
  }

  return (
    <>
      <ListRow
        label="Send feedback"
        sublabel="Tell us what works and what doesn't"
        onClick={() => setOpen(true)}
        chevron
      />
      <Sheet open={open} onClose={close} title="Send feedback">
        {sent ? (
          <div className="feedback">
            <p role="status">Thanks! It's on its way to us.</p>
            <Button block onClick={close}>
              Done
            </Button>
          </div>
        ) : (
          <div className="feedback">
            <label htmlFor={id}>What's on your mind?</label>
            <textarea
              id={id}
              className="field__input feedback__text"
              rows={5}
              maxLength={TEXT_MAX}
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                setNote(null);
              }}
            />
            <p className="feedback__hint">Sent with the screen you were on.</p>
            {note ? (
              <p className="auth__note" role="alert">
                {note}
              </p>
            ) : null}
            <Button block disabled={busy} onClick={() => void send()}>
              Send
            </Button>
          </div>
        )}
      </Sheet>
    </>
  );
}
