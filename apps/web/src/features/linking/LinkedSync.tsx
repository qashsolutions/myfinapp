import { useEffect } from "react";
import { useDb } from "../../data/DbProvider.tsx";
import { ignoreClosed } from "../../data/db.ts";
import { SYNC_EVERY_MS, syncIfDue } from "./sync.ts";

/**
 * Mounted once in AppShell (chunk 3.3): pulls linked accounts on open, when the app comes back
 * to the foreground or the network returns, and every 15 minutes while open. Does nothing, and
 * asks the server nothing, on a device without a linked account.
 */
export function LinkedSync() {
  const { db } = useDb();
  useEffect(() => {
    let running = false;
    const run = () => {
      if (running || (typeof navigator !== "undefined" && navigator.onLine === false)) return;
      running = true;
      // Like the backup and household syncs: the database closes on sign-out, deletion and
      // between tests, and a background sync then just stops; any other failure waits for the
      // next run (a person-started sync shows its own message).
      void syncIfDue(db)
        .catch(ignoreClosed)
        .catch(() => null)
        .finally(() => {
          running = false;
        });
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") run();
    };
    run();
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", run);
    const timer = window.setInterval(run, SYNC_EVERY_MS);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", run);
      window.clearInterval(timer);
    };
  }, [db]);
  return null;
}
