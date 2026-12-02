import type { ConsentText } from "./billing.ts";

type ConsentKind = NonNullable<ConsentText["points"][number]["icon"]>;

/** The server's lines for an offer, each with its icon (October 28, 2026: never written here). */
export function ConsentPoints({ consent }: { consent: ConsentText }) {
  return (
    <ul className="consent__points">
      {consent.points.map((point) => (
        <li key={point.text}>
          <span className="consent__icon" aria-hidden="true">
            {point.icon ? <ConsentIcon kind={point.icon} /> : null}
          </span>
          <span>{point.text}</span>
        </li>
      ))}
    </ul>
  );
}

function ConsentIcon({ kind }: { kind: ConsentKind }) {
  const d: Record<ConsentKind, string> = {
    price:
      "M12 3v18M16.5 7.5c0-1.7-2-3-4.5-3s-4.5 1.3-4.5 3 2 2.6 4.5 3.2 4.5 1.5 4.5 3.3-2 3-4.5 3-4.5-1.3-4.5-3",
    renew:
      "M4 12a8 8 0 0 1 13.7-5.6L20 8.7M20 4v4.7h-4.7M20 12a8 8 0 0 1-13.7 5.6L4 15.3M4 20v-4.7h4.7",
    cancel: "M6 4h12v16H6zM9 9l6 6M15 9l-6 6",
    card: "M3 7h18v11H3zM3 11h18M7 15h3",
    lock: "M6 11h12v10H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3M12 15v2.5",
    clock: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M12 7.5V12l3 2",
    term: "M5 5h14v15H5zM5 9h14M9 3v4M15 3v4",
    refund: "M9 14 4 9l5-5M4 9h11a5 5 0 0 1 0 10h-3",
    unlink: "M9 15l6-6M10 6l1-1a4 4 0 0 1 6 6l-1 1M14 18l-1 1a4 4 0 0 1-6-6l1-1",
  };
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
      <path
        d={d[kind]}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
