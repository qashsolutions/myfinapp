/**
 * A small icon for each built-in category (December 1, 2026: "more visual, user friendly"),
 * drawn in the row's own colour; the person's own categories and Uncategorized get a dot or a
 * question mark. Decoration: the category's name is always beside it.
 */
const PATHS: Record<string, string> = {
  "cat-rent": "M3 11l9-7 9 7M5 10v10h14V10M10 20v-6h4v6",
  "cat-groceries": "M3 4h2l2.5 11h11L21 7H6.5M9 20h.01M18 20h.01",
  "cat-utilities": "M13 3L5 14h6l-1 7 8-11h-6l1-7z",
  "cat-transport": "M5 16l1.5-5h11l1.5 5M4 16h16v3H4zM7 19v1M17 19v1M7.5 13.5h.01M16.5 13.5h.01",
  "cat-insurance": "M12 3l7 3v5c0 5-3.5 8-7 10-3.5-2-7-5-7-10V6l7-3z",
  "cat-interest": "M19 5L5 19M7 7h.01M17 17h.01",
  "cat-dining": "M7 3v8M5 3v5a2 2 0 0 0 4 0V3M7 11v10M16 3c-2 1-3 4-3 7h3v11",
  "cat-shopping": "M6 8h12l-1 12H7L6 8zM9 8a3 3 0 0 1 6 0",
  "cat-subscriptions": "M4 12a8 8 0 0 1 14-5l2 2M20 12a8 8 0 0 1-14 5l-2-2M20 4v5h-5M4 20v-5h5",
  "cat-fun": "M12 3l2.6 5.6 6 .7-4.5 4.1 1.2 6L12 16.5 6.7 19.4l1.2-6L3.4 9.3l6-.7L12 3z",
  "cat-zelle": "M8 7a3 3 0 1 0 0 .01M3 20c0-3 2.5-5 5-5s5 2 5 5M15 9h6M18 6l3 3-3 3",
  "cat-cash": "M3 7h18v10H3zM12 12h.01M6 10v4M18 10v4",
  "cat-savings": "M5 11a7 6 0 0 1 14 0v2a7 6 0 0 1-14 0zM12 5V3M9 11h6",
  "cat-investing": "M3 17l6-6 4 4 7-8M15 7h5v5",
  "cat-extra-loans": "M12 4v12M7 11l5 5 5-5M5 20h14",
  "cat-debt-payoff": "M3 6h18v12H3zM3 10h18M7 15h3",
  "cat-other": "M6 12h.01M12 12h.01M18 12h.01",
  "cat-paycheck": "M4 7h16v12H4zM9 7V5h6v2M4 12h16",
  "cat-side-income": "M12 3v18M16 7H10a3 3 0 0 0 0 6h4a3 3 0 0 1 0 6H8",
  "cat-refund": "M9 14l-5-5 5-5M4 9h10a6 6 0 0 1 0 12h-3",
  "cat-other-income": "M12 5v14M5 12h14",
};

export function CategoryIcon({ id, size = 18 }: { id: string | null; size?: number }) {
  const path = id ? PATHS[id] : "M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.8.4-1 1-1 1.7M12 17h.01";
  return (
    <svg
      className="cat-icon"
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {path ? <path d={path} /> : <circle cx="12" cy="12" r="4" />}
    </svg>
  );
}
