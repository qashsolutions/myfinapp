import { trimSpaces } from "@stackd/rules/text";
import { Button } from "@stackd/ui";
import { useLiveQuery } from "dexie-react-hooks";
import { useId, useRef, useState } from "react";
import { useDb } from "../../data/DbProvider.tsx";
import { byLabel } from "../../lib/order.ts";
import type { Lookups } from "../entries/useEntries.ts";
import {
  type Filter,
  isFiltered,
  NO_FILTER,
  readViews,
  removeView,
  saveView,
  VIEW_NAME_MAX,
  VIEWS_KEY,
} from "./views.ts";

/** Filters on Transactions and saved views (December 7, 2026); the data side is views.ts. */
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
          {filter.category_id && !lookups?.categories.has(filter.category_id) ? (
            <option value={filter.category_id}>A removed category</option>
          ) : null}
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
          {filter.account_id && !lookups?.accounts.has(filter.account_id) ? (
            <option value={filter.account_id}>A removed account</option>
          ) : null}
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
