import { Button } from "@stackd/ui";
import { useLiveQuery } from "dexie-react-hooks";
import { useRef, useState } from "react";
import { useDb } from "../../data/DbProvider.tsx";
import { ignoreClosed } from "../../data/db.ts";
import { APP_NAME } from "../../lib/brand.ts";
import { saveSetting } from "../bills/debtPlan.ts";
import { type HomeGroupId, readOpen, writeOpen } from "../home/homeGroups.ts";

/**
 * "What brings you to Qash?" (owner, December 14, 2026, after Monarch's question: all in one
 * place, organised, no friction). Asked once at the top of Make Qash yours; the answer opens the
 * matching parents on Home. Kept on this device in `settings` `onboarding.why`; never sent.
 */
export const WHY_KEY = "onboarding.why";

const WHY_GROUPS: Array<{
  label: string;
  reasons: Array<{ id: string; label: string; icon: string; opens: HomeGroupId[] }>;
}> = [
  {
    label: "Your money",
    reasons: [
      { id: "all", label: "See it all in one place", icon: "stack", opens: ["money", "recent"] },
      { id: "invest", label: "Track investments", icon: "growth", opens: ["money"] },
      { id: "partner", label: "With my partner", icon: "two", opens: ["goals"] },
    ],
  },
  {
    label: "Your goals",
    reasons: [
      { id: "spend", label: "Spend less", icon: "down", opens: ["spending"] },
      { id: "save", label: "Save for a goal", icon: "jar", opens: ["goals"] },
      { id: "debt", label: "Pay off debt", icon: "card", opens: ["money"] },
    ],
  },
];

const ICONS: Record<string, string> = {
  stack: "M4 7h16M4 12h16M4 17h10",
  growth: "M4 18l5-5 4 3 7-8M15 8h5v5",
  two: "M9 11a3 3 0 100-6 3 3 0 000 6zm7 0a3 3 0 100-6M3 20c0-3 3-5 6-5s6 2 6 5m2-5c2.5 0 4 2 4 5",
  down: "M12 4v14m0 0l-5-5m5 5l5-5",
  jar: "M8 4h8M7 7h10v11a2 2 0 01-2 2H9a2 2 0 01-2-2V7zm3 6h4",
  card: "M3 7h18v10H3zM3 11h18M7 15h3",
};

type Saved = { picked: string[] } | "skipped";

export function WhyQashBlock() {
  const { db } = useDb();
  const saved = useLiveQuery(
    async () => ({ value: (await db.settings.get(WHY_KEY))?.value as Saved | undefined }),
    [db],
  );
  const [picked, setPicked] = useState<string[]>([]);
  const [editing, setEditing] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const first = useRef<HTMLButtonElement>(null);
  if (!saved) return null;
  const answer = saved.value;
  const all = WHY_GROUPS.flatMap((g) => g.reasons);

  if (answer && !editing) {
    if (answer === "skipped") return null;
    const names = all.filter((r) => answer.picked.includes(r.id)).map((r) => r.label);
    return (
      <p className="why__done">
        You picked: {names.join(", ")}.{" "}
        <button
          type="button"
          className="why__change"
          onClick={() => {
            setPicked(answer.picked);
            setEditing(true);
          }}
        >
          Change
        </button>
      </p>
    );
  }

  const toggle = (id: string) => {
    setProblem(null);
    setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  };
  const save = () => {
    if (picked.length === 0) {
      setProblem("Pick at least one, or tap Skip.");
      first.current?.focus();
      return;
    }
    const opens = new Set<HomeGroupId>(readOpen());
    for (const r of all) if (picked.includes(r.id)) for (const g of r.opens) opens.add(g);
    writeOpen([...opens]);
    setEditing(false);
    void saveSetting(db, WHY_KEY, { picked }).catch(ignoreClosed);
  };

  return (
    <section className="why" aria-labelledby="why-title">
      <h2 className="why__title" id="why-title">
        What brings you to {APP_NAME}?
      </h2>
      <p className="why__line">Pick all that fit. We'll show those first.</p>
      {WHY_GROUPS.map((g, gi) => (
        <fieldset className="why__group" key={g.label}>
          <legend className="why__legend">{g.label}</legend>
          <div className="why__tiles">
            {g.reasons.map((r, ri) => {
              const on = picked.includes(r.id);
              return (
                <button
                  key={r.id}
                  ref={gi === 0 && ri === 0 ? first : undefined}
                  type="button"
                  className={`why__tile${on ? " why__tile--on" : ""}`}
                  aria-pressed={on}
                  onClick={() => toggle(r.id)}
                >
                  <svg aria-hidden="true" viewBox="0 0 24 24" width="26" height="26">
                    <path d={ICONS[r.icon]} />
                  </svg>
                  <span>{r.label}</span>
                  <span className="why__check" aria-hidden="true">
                    {on ? "✓" : ""}
                  </span>
                </button>
              );
            })}
          </div>
        </fieldset>
      ))}
      {problem ? (
        <p className="auth__error" role="alert">
          {problem}
        </p>
      ) : null}
      <div className="why__actions">
        <Button onClick={save}>Continue</Button>
        <Button
          variant="ghost"
          onClick={() => {
            setEditing(false);
            void saveSetting(db, WHY_KEY, "skipped").catch(ignoreClosed);
          }}
        >
          Skip
        </Button>
      </div>
    </section>
  );
}
