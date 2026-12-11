import { type ReactNode, useId, useState } from "react";

/**
 * Two or three Insights cards as one (owner, December 10, 2026: "merge some cards while not
 * losing any info"): the area's name, a switch between the pictures, then the chosen card as it
 * was, every number kept. The switch sits outside the card, which is itself a link. The pick is
 * remembered on this device only.
 */
export function MergedInsight<K extends string>({
  id,
  title,
  views,
  render,
}: {
  id: string;
  title: string;
  views: readonly (readonly [K, string])[];
  render: (view: K) => ReactNode;
}) {
  const key = `stackd.insights.view.${id}`;
  const ids = useId();
  const [view, setView] = useState<K>(() => {
    try {
      const saved = localStorage.getItem(key);
      const known = views.find(([k]) => k === saved);
      if (known) return known[0];
    } catch {
      // Storage may be off; the first picture is fine.
    }
    return views[0]?.[0] as K;
  });
  const pick = (k: K) => {
    setView(k);
    try {
      localStorage.setItem(key, k);
    } catch {
      // Not remembered this time.
    }
  };
  return (
    <section className="insight-merged" aria-labelledby={`${ids}-t`}>
      <div className="insight-merged__head">
        <span className="insight-merged__title" id={`${ids}-t`}>
          {title}
        </span>
        <div className="insight-merged__views">
          {views.map(([k, label]) => (
            <button
              key={k}
              type="button"
              className={`insight-merged__view${k === view ? " insight-merged__view--on" : ""}`}
              aria-pressed={k === view}
              onClick={() => pick(k)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      <div className="insight-merged__body">{render(view)}</div>
    </section>
  );
}
