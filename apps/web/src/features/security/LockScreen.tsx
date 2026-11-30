import { Button } from "@stackd/ui";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { Logo } from "../../app/layout/Logo.tsx";
import { api } from "../../data/api.ts";
import { APP_NAME } from "../../lib/brand.ts";
import { biometricName } from "../../lib/platform.ts";
import { NoBiometricsHelp } from "../auth/NoBiometricsHelp.tsx";
import { useSession } from "../auth/useSession.tsx";
import { Recover } from "./Recover.tsx";
import { assertPasskey, PasskeyError, unlockOnDevice } from "./webauthn.ts";

/**
 * Lock screen (mockup F1Lock): after 5 idle minutes, or on a device that has not passed a
 * passkey check yet (a new device). The platform offers the device passcode itself when
 * biometrics fail, so there is one Unlock button.
 *
 * With no network (invariant 36) the same button checks the passkey on this device only and
 * opens what is stored here; the server asks again once the device is back online.
 */
export function LockScreen() {
  const session = useSession();
  const navigate = useNavigate();
  const bio = biometricName();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const offline = session.offline;
  const newDevice = !offline && !session.info?.passkey_verified_at;
  // Every passkey lost (invariant 74): a device signed in with an email code can ask to get
  // back in; one that already asked opens straight on where it stands.
  const [recovering, setRecovering] = useState(false);
  useEffect(() => {
    if (!newDevice) return;
    let alive = true;
    void api.GET("/api/auth/recovery").then((r) => {
      if (alive && r.data && r.data.status !== "none") setRecovering(true);
    });
    return () => {
      alive = false;
    };
  }, [newDevice]);

  useEffect(() => {
    document.title = `${APP_NAME} is locked`;
  }, []);

  async function unlock() {
    setBusy(true);
    setError(null);
    // The server is asked first, even when the last check found it unreachable: it may be back,
    // and a check on this device alone would open a session the server still holds locked, which
    // locks again at the next call. Only when it can't be reached does the passkey check run on
    // this device alone (no Touch ID prompt is shown before the server answers).
    let local = false;
    try {
      try {
        const at = await assertPasskey("unlock");
        session.unlocked(at);
        return;
      } catch (err) {
        if (!(err instanceof PasskeyError && err.code === "offline")) throw err;
        local = true;
      }
      await unlockOnDevice();
      session.unlockedOffline();
    } catch (err) {
      const e = err instanceof PasskeyError ? err : null;
      if (local && e?.code === "no_passkeys") {
        setError("You're offline. Connect once to unlock here. After that, it works offline too.");
        return;
      }
      setError(
        e?.code === "offline"
          ? e.message
          : e?.code === "cancelled"
            ? `${bio} didn't match or was cancelled. Try again, or use your device passcode.`
            : e?.code === "no_passkeys"
              ? "This account has no passkey yet."
              : `${bio} didn't match. Try again, or use your device passcode.`,
      );
    } finally {
      setBusy(false);
    }
  }

  async function signOut() {
    await session.signOut();
    navigate("/welcome", { replace: true });
  }

  if (recovering) return <Recover onBack={() => setRecovering(false)} />;

  return (
    <div className="auth">
      <div className="auth__spacer" />
      <div className="auth__centre">
        <Logo size={84} />
        <h1 className="auth__title">{newDevice ? "Confirm it's you" : `${APP_NAME} is locked`}</h1>
        <p className="auth__lead">
          {offline
            ? "You're offline. Unlock to use what's on this device. It syncs when you're back."
            : newDevice
              ? "Use the passkey you made at sign-up."
              : `Locked after ${Math.round((session.info?.lock_after_seconds ?? 300) / 60)} minutes without activity. Unlock to pick up where you left off.`}
        </p>
        {error ? (
          <p className="auth__error" role="alert">
            {error}
          </p>
        ) : null}
      </div>
      <div className="auth__spacer" />
      <div className="auth__actions">
        <Button block onClick={unlock} disabled={busy}>
          {busy ? "Waiting for your device…" : `Unlock with ${bio}`}
        </Button>
        <NoBiometricsHelp onUsePhone={unlock} />
        {newDevice ? (
          // A passkey can only be added once unlocked (the server asks for a passkey check
          // first), so a new device unlocks with the one it has elsewhere; once in, Me → Sign-in
          // & security adds one here.
          <p className="auth__hint">
            No passkey on this device? Tap Unlock, then pick the device with it. Once in, add one in
            Sign-in &amp; security.
          </p>
        ) : null}
        {newDevice ? (
          <Button block variant="secondary" onClick={() => setRecovering(true)}>
            Lost your passkeys?
          </Button>
        ) : null}
        <Button block variant="ghost" onClick={signOut}>
          Sign out
        </Button>
      </div>
    </div>
  );
}
