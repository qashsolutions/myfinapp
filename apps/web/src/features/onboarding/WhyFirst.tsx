import { Link } from "react-router";
import { WHY_ICONS, type WhyReason } from "./why.ts";

/**
 * Says the order follows the person's own answer (December 14, 2026): their picks as icons,
 * "Yours first", and Change. Shown only where the answer changed the order.
 */
export function WhyFirst({ picked }: { picked: WhyReason[] }) {
  if (picked.length === 0) return null;
  return (
    <p className="why-first">
      <span className="why-first__icons" aria-hidden="true">
        {picked.map((r) => (
          <svg key={r.id} aria-hidden="true" viewBox="0 0 24 24" width="16" height="16">
            <path d={WHY_ICONS[r.icon]} />
          </svg>
        ))}
      </span>
      <span>
        Yours first: <strong>{picked.map((r) => r.label).join(", ")}</strong>
      </span>
      <Link to="/me/look" state={{ highlight: "why" }} className="why-first__change">
        Change
      </Link>
    </p>
  );
}
