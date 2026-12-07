import { trimSpaces } from "@stackd/rules/text";
import { Button } from "@stackd/ui";
import { useLiveQuery } from "dexie-react-hooks";
import { useId, useRef, useState } from "react";
import { useDb } from "../../data/DbProvider.tsx";
import { type Entry, newId, type StackdDb } from "../../data/db.ts";
import { byLabel } from "../../lib/order.ts";
import type { Lookups } from "../entries/useEntries.ts";

/**
 * Filters on Transactions, and saved views (December 7, 2026, after Monarch's saved filters):
 * a category, an account and money in or out, and the same filter saved under a name to reopen
 * in one tap. Views live in `settings` (synced, exported), never on the server.
 */
export const VIEWS_KEY = "transactions.views";
export const VIEW_NAME_MAX = 24;

export interface Filter {
  category_id: string | null;
  account_id: string | null;
  direction: "in" | "out" | null;
}

export interface SavedView extends Filter {
  id: string;
  name: string;
  created_at: string;
}

export const NO_FILTER: Filter = { category_id: null, account_id: null, direction: null };

export function isFiltered(f: Filter): boolean {
  return f.category_id !== null || f.account_id !== null || f.direction !== null;
}

export function applyFilter(entries: Entry[], f: Filter): Entry[] {
  return entries.filter(
    (e) =>
      (f.category_id === null || e.category_id === f.category_id) &&
      (f.account_id === null || e.account_id === f.account_id) &&
      (f.direction === null || e.direction === f.direction),
  );
}

function readViews(raw: unknown): SavedView[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (v): v is SavedView =>
      !!v && typeof v === "object" && typeof v.id === "string" && typeof v.name === "string",
  );
}

export async function saveView(db: StackdDb, name: string, f: Filter): Promise<SavedView> {
  const views = readViews((await db.settings.get(VIEWS_KEY))?.value);
  const view: SavedView = { ...f, id: newId(), name, created_at: new Date().toISOString() };
  await db.settings.put({
    key: VIEWS_KEY,
    value: [...views, view],
    updated_at: new Date().toISOString(),
  });
  return view;
}

export async function removeView(db: StackdDb, id: string): Promise<void> {
  const views = readViews((await db.settings.get(VIEWS_KEY))?.value);
  await db.settings.put({
    key: VIEWS_KEY,
    value: views.filter((v) => v.id !== id),
    updated_at: new Date().toISOString(),
  });
}

export function TransactionFilters({
  filter,
  onChange,
  lookups,
}: {
  filter: Filter;
  onChange: (f: Filter) => void;
  lookups: Lookups | undefined;
}) {
  const { db } = useDb();
  const ids = useId();
  const views = useLiveQuery(
    async () => readViews((await db.settings.get(VIEWS_KEY))?.value),
    [db],
  );
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const nameBox = useRef<HTMLInputElement>(null);
  const active = views?.find(
    (v) =>
      v.category_id === filter.category_id &&
      v.account_id === filter.account_id &&
      v.direction === filter.direction,
  );
  const categories = [...(lookups?.categories.values() ?? [])]
    .filter((c) => !c.hidden)
    .sort((a, b) => byLabel(a.name, b.name));
  const accounts = [...(lookups?.accounts.values() ?? [])].sort((a, b) =>
    byLabel(a.label, b.label),
  );

  async function save() {
    const clean = trimSpaces(name);
    if (!clean || clean.length > VIEW_NAME_MAX) {
      setError(`Name it, up to ${VIEW_NAME_MAX} letters.`);
      nameBox.current?.focus();
      return;
    }
    await saveView(db, clean, filter);
    setNaming(false);
    setName("");
    setError(null);
  }

  return (
    <div className="tx-filters">
      {views && views.length > 0 ? (
        <fieldset className="tx-filters__views">
          <legend className="sr-only">Saved views</legend>
          {views.map((v) => (
            <button
              key={v.id}
              type="button"
              className="chip-option"
              aria-pressed={active?.id === v.id}
              onClick={() =>
                onChange(
                  active?.id === v.id
                    ? NO_FILTER
                    : {
                        category_id: v.category_id,
                        account_id: v.account_id,
                        direction: v.direction,
                      },
                )
              }
            >
              {v.name}
            </button>
          ))}
        </fieldset>
      ) : null}
      <div className="tx-filters__row">
        <select
          className="auth__input"
          aria-label="Category"
          value={filter.category_id ?? ""}
          onChange={(e) => onChange({ ...filter, category_id: e.target.value || null })}
        >
          <option value="">Every category</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        <select
          className="auth__input"
          aria-label="Account"
          value={filter.account_id ?? ""}
          onChange={(e) => onChange({ ...filter, account_id: e.target.value || null })}
        >
          <option value="">Every account</option>
          {accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.label}
            </option>
          ))}
        </select>
        <select
          className="auth__input"
          aria-label="In or out"
          value={filter.direction ?? ""}
          onChange={(e) =>
            onChange({
              ...filter,
              direction: e.target.value === "in" ? "in" : e.target.value === "out" ? "out" : null,
            })
          }
        >
          <option value="">In and out</option>
          <option value="in">In only</option>
          <option value="out">Out only</option>
        </select>
      </div>
      {isFiltered(filter) ? (
        <div className="tx-filters__actions">
          <Button size="sm" variant="ghost" onClick={() => onChange(NO_FILTER)}>
            Clear
          </Button>
          {active ? (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => void removeView(db, active.id).then(() => onChange(NO_FILTER))}
            >
              Remove “{active.name}”
            </Button>
          ) : naming ? null : (
            <Button size="sm" variant="secondary" onClick={() => setNaming(true)}>
              Save this view
            </Button>
          )}
        </div>
      ) : null}
      {naming && !active ? (
        <div className="tx-filters__name">
          <label className="auth__field" htmlFor={`${ids}-name`}>
            <span className="auth__label">View name</span>
            <input
              id={`${ids}-name`}
              ref={nameBox}
              className="auth__input"
              placeholder="e.g. Card groceries"
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                setError(null);
              }}
            />
          </label>
          {error ? (
            <p className="auth__error" role="alert">
              {error}
            </p>
          ) : null}
          <Button size="sm" onClick={() => void save()}>
            Save
          </Button>
        </div>
      ) : null}
    </div>
  );
}
