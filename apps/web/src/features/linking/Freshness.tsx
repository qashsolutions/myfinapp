import { Button } from "@stackd/ui";
import { useLiveQuery } from "dexie-react-hooks";
import { useEffect, useRef, useState } from "react";
import { useLocation } from "react-router";
import { api, failureOf } from "../../data/api.ts";
import { useDb } from "../../data/DbProvider.tsx";
import { ignoreClosed } from "../../data/db.ts";
import { formatSince } from "../../lib/format.ts";
import { bankName } from "./anchorText.ts";
import { linkErrorText } from "./linking.ts";
import { describeReport, LAST_SYNC_KEY, syncAll } from "./sync.ts";

/**
 * When the numbers were last pulled from the bank (owner, December 1, 2026: "should we also
 * show when we pulled the data?"): "Updated from Chase · 5 min ago", with Refresh to pull now.
 * Only on a device with a linked account. The bank may still post some rows overnight.
 */
export function Freshness() {
  const { db } = useDb();
  const data = useLiveQuery(async () => {
    const linked = (await db.accounts.toArray()).filter((a) => a.linked);
    if (linked.length === 0) return null;
    const last = (await db.settings.get(LAST_SYNC_KEY))?.value;
    return {
      last: typeof last === "string" ? last : null,
      banks: [...new Set(linked.map((a) => bankName(a)))],
    };
  }, [db]);
  // "5 min ago" keeps itself current.
  const [, tick] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => tick((n) => n + 1), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  // Search's "Refresh linked banks" lands here asking for a pull, once (December 7, 2026).
  const asked = !!(useLocation().state as { refresh?: boolean } | null)?.refresh;
  const pulled = useRef(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: refresh reads the same db; once per visit
  useEffect(() => {
    if (!asked || !data || pulled.current) return;
    pulled.current = true;
    void refresh();
  }, [asked, data]);
  if (!data) return null;

  async function refresh() {
    setBusy(true);
    setNote(null);
    try {
      const r = await api.GET("/api/linking");
      const failure = failureOf(r);
      if (failure) {
        setNote(linkErrorText(failure.code));
        return;
      }
      const { report, failures } = await syncAll(db, r.data?.connections ?? []);
      if (failures.length) setNote(linkErrorText(failures[0]?.code ?? ""));
      else setNote(describeReport(report) ? `${describeReport(report)}.` : "Up to date.");
    } catch (err) {
      ignoreClosed(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="freshness" role="status" id="freshness">
      <span>
        Updated from {data.banks.join(" and ")} · {data.last ? formatSince(data.last) : "not yet"}
        {note ? ` · ${note}` : ""}
      </span>
      <Button size="sm" variant="ghost" onClick={() => void refresh()} disabled={busy}>
        {busy ? "Updating…" : "Refresh"}
      </Button>
    </div>
  );
}
