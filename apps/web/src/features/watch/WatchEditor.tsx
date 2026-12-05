import "./watch.css";

import { Button, Card } from "@stackd/ui";
import { useLiveQuery } from "dexie-react-hooks";
import { useEffect, useId, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { ScreenHeader } from "../../app/layout/ScreenHeader.tsx";
import { useDb } from "../../data/DbProvider.tsx";
import { parseAmount } from "../../engine/bridge.ts";
import { formatCents, todayIso } from "../../lib/format.ts";
import { byLabel } from "../../lib/order.ts";
import { useLookups } from "../entries/useEntries.ts";
import { merchantKey } from "../search/dataSearch.ts";
import { useUsual, useWatchList } from "./useWatches.ts";
import { removeWatch, upsertWatch, type WatchKind } from "./watches.ts";

const KINDS: Array<[WatchKind, string]> = [
  ["category", "A category"],
  ["merchant", "A merchant"],
  ["tag", "A tag"],
];

/**
 * Add or change a watch (`/watch/new`, `?id=` to change one, `?kind=&value=` to start from a
 * suggestion). What to watch, then a monthly limit: the person's usual is offered first and any
 * amount of their own is taken (parsed by the engine). Save is never greyed out: with something
 * missing it says what, and focuses it.
 */
export function WatchEditor() {
  const ids = useId();
  const { db } = useDb();
  const navigate = useNavigate();
  const lookups = useLookups();
  const list = useWatchList();
  const [params] = useSearchParams();
  const editing = list?.find((w) => w.id === params.get("id")) ?? null;
  const [kind, setKind] = useState<WatchKind>("category");
  const [category, setCategory] = useState("");
  const [text, setText] = useState("");
  const [limit, setLimit] = useState("");
  const [error, setError] = useState<{ field: "what" | "limit"; text: string } | null>(null);
  const selectRef = useRef<HTMLSelectElement>(null);
  const textRef = useRef<HTMLInputElement>(null);
  const limitRef = useRef<HTMLInputElement>(null);
  const [ready, setReady] = useState(false);

  // Start from the watch being changed, or from a suggestion in the address.
  useEffect(() => {
    if (ready || list === undefined) return;
    const asked = params.get("kind");
    const start = editing ?? {
      kind: asked === "merchant" || asked === "tag" ? asked : "category",
      value: params.get("value") ?? "",
      limit_cents: 0,
    };
    setKind(start.kind);
    if (start.kind === "category") setCategory(start.value);
    else setText(start.value);
    if (start.limit_cents > 0) setLimit((start.limit_cents / 100).toFixed(2));
    setReady(true);
  }, [ready, list, editing, params]);

  const categories = lookups
    ? [...lookups.categories.values()]
        .filter((c) => c.kind === "expense" && !c.hidden)
        .sort((a, b) => byLabel(a.name, b.name))
    : [];
  const value = kind === "category" ? category : text.trim().replace(/^#/, "");
  const usual = useUsual(value ? { kind, value } : null, todayIso());
  const merchants = useLiveQuery(async () => {
    const recent = await db.entries.orderBy("date").reverse().limit(400).toArray();
    const counts = new Map<string, number>();
    for (const e of recent)
      if (e.direction === "out" && !e.is_transfer) {
        const m = merchantKey(e);
        if (m) counts.set(m, (counts.get(m) ?? 0) + 1);
      }
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 12)
      .map(([m]) => m);
  }, [db]);
  const tags = useLiveQuery(
    async () => (await db.entries.orderBy("tags").uniqueKeys()).map(String),
    [db],
  );
  const usualText = usual ? (usual / 100).toFixed(2) : null;

  async function save() {
    if (!value) {
      setError({ field: "what", text: "Pick what to watch." });
      (kind === "category" ? selectRef.current : textRef.current)?.focus();
      return;
    }
    let cents = 0;
    try {
      cents = await parseAmount(limit);
    } catch {
      cents = 0;
    }
    if (!(cents > 0)) {
      setError({ field: "limit", text: "Type a limit, like $300." });
      limitRef.current?.focus();
      return;
    }
    const label =
      kind === "category"
        ? (lookups?.categories.get(value)?.name ?? "Category")
        : kind === "tag"
          ? `#${value}`
          : value;
    await upsertWatch(db, { id: editing?.id, kind, value, label, limit_cents: cents });
    navigate("/watch");
  }

  const whatLabel = kind === "category" ? "Category" : kind === "merchant" ? "Merchant" : "Tag";
  return (
    <>
      <ScreenHeader
        title={editing ? "Change a watch" : "Watch something"}
        back="/watch"
        actions={null}
      />
      <Card>
        <fieldset className="segmented" style={{ border: 0, margin: 0 }}>
          <legend className="sr-only">What to watch</legend>
          {KINDS.map(([k, label]) => (
            <label className="segmented__option" key={k}>
              <input
                className="segmented__input"
                type="radio"
                name={`${ids}-kind`}
                value={k}
                checked={kind === k}
                onChange={() => {
                  setKind(k);
                  setError(null);
                }}
              />
              {label}
            </label>
          ))}
        </fieldset>
        <div className="auth__field">
          <label className="auth__label" htmlFor={`${ids}-what`}>
            {whatLabel}
          </label>
          {kind === "category" ? (
            <select
              id={`${ids}-what`}
              className="auth__input"
              ref={selectRef}
              value={category}
              onChange={(e) => {
                setCategory(e.target.value);
                setError(null);
              }}
            >
              <option value="">Pick one</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          ) : (
            <input
              id={`${ids}-what`}
              className="auth__input"
              ref={textRef}
              list={`${ids}-options`}
              value={text}
              placeholder={kind === "merchant" ? "Like Netflix" : "Like trip"}
              onChange={(e) => {
                setText(e.target.value);
                setError(null);
              }}
            />
          )}
        </div>
        {kind !== "category" ? (
          <datalist id={`${ids}-options`}>
            {(kind === "merchant" ? (merchants ?? []) : (tags ?? [])).map((o) => (
              <option key={o} value={o} />
            ))}
          </datalist>
        ) : null}
        {error?.field === "what" ? (
          <p className="auth__error" role="alert">
            {error.text}
          </p>
        ) : null}
        {usual && usualText ? (
          <button
            type="button"
            className="chip-option watch-usual"
            aria-pressed={limit === usualText}
            onClick={() => {
              setLimit(usualText);
              setError(null);
            }}
          >
            Your usual {formatCents(usual)}
          </button>
        ) : null}
        <label className="auth__field">
          <span className="auth__label">Limit a month</span>
          <input
            className="auth__input"
            ref={limitRef}
            inputMode="decimal"
            placeholder="$300"
            value={limit}
            onChange={(e) => {
              setLimit(e.target.value);
              setError(null);
            }}
          />
        </label>
        {error?.field === "limit" ? (
          <p className="auth__error" role="alert">
            {error.text}
          </p>
        ) : null}
        <div className="watch-item__acts">
          <Button onClick={() => void save()}>{editing ? "Save" : "Start watching"}</Button>
          {editing ? (
            <Button
              variant="secondary"
              onClick={async () => {
                await removeWatch(db, editing.id);
                navigate("/watch");
              }}
            >
              Stop watching
            </Button>
          ) : null}
        </div>
      </Card>
      <p className="auth__fineprint">Your Budget alert says when it's close.</p>
    </>
  );
}
