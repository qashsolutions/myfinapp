/**
 * One short line under each built-in category in the pickers (owner, November 30, 2026: hints
 * rather than tooltips, which a phone can't hover). A category the person made has none.
 */
export const CATEGORY_HINT: Record<string, string> = {
  "cat-rent": "home payment",
  "cat-groceries": "food for home",
  "cat-utilities": "power, water, phone, internet",
  "cat-transport": "gas, rides, car, flights",
  "cat-insurance": "car, home, health cover",
  "cat-interest": "card interest, bank fees",
  "cat-dining": "eating out, takeaway",
  "cat-shopping": "stores, online, personal care",
  "cat-subscriptions": "monthly apps and services",
  "cat-fun": "movies, trips, hobbies",
  "cat-zelle": "money sent to people",
  "cat-cash": "cash from an ATM",
  "cat-savings": "money set aside",
  "cat-investing": "stocks, funds, brokerage",
  "cat-extra-loans": "extra toward principal",
  "cat-debt-payoff": "card and loan payments",
  "cat-other": "anything else",
  "cat-paycheck": "your pay",
  "cat-side-income": "gigs, sales, money in",
  "cat-refund": "money back",
  "cat-other-income": "interest, gifts",
};

/**
 * Everyday words people type when looking for a category (owner, December 1, 2026: "a search
 * bar with these topics"), beyond the name and its hint. Search only: nothing is sorted by them.
 */
export const CATEGORY_WORDS: Record<string, string[]> = {
  "cat-rent": ["rent", "mortgage", "house", "apartment", "landlord", "hoa"],
  "cat-groceries": ["grocery", "supermarket", "market", "food", "produce", "snacks"],
  "cat-utilities": [
    "electric",
    "power",
    "gas",
    "bill",
    "water",
    "internet",
    "wifi",
    "phone",
    "mobile",
    "cable",
  ],
  "cat-transport": [
    "gas",
    "fuel",
    "uber",
    "lyft",
    "taxi",
    "parking",
    "toll",
    "train",
    "bus",
    "car",
    "flight",
    "airline",
  ],
  "cat-insurance": ["insurance", "premium", "auto", "home", "health", "life", "policy"],
  "cat-interest": ["interest", "fee", "fees", "late", "charge", "overdraft"],
  "cat-dining": [
    "restaurant",
    "lunch",
    "dinner",
    "breakfast",
    "coffee",
    "cafe",
    "takeout",
    "delivery",
    "food",
  ],
  "cat-shopping": ["clothes", "amazon", "store", "online", "salon", "haircut", "beauty", "gift"],
  "cat-subscriptions": ["netflix", "spotify", "streaming", "app", "membership", "subscription"],
  "cat-fun": [
    "movie",
    "movies",
    "concert",
    "game",
    "games",
    "hobby",
    "trip",
    "vacation",
    "travel",
    "hotel",
  ],
  "cat-zelle": ["zelle", "venmo", "cash", "app", "friend", "family", "sent"],
  "cat-cash": ["atm", "cash", "withdrawal"],
  "cat-savings": ["savings", "save", "emergency"],
  "cat-investing": [
    "stocks",
    "invest",
    "investing",
    "brokerage",
    "fidelity",
    "vanguard",
    "retirement",
  ],
  "cat-extra-loans": ["principal", "extra", "loan", "mortgage"],
  "cat-debt-payoff": ["card", "payment", "loan", "credit", "debt"],
  "cat-other": ["other", "misc"],
};

/** Categories matching what was typed: the name first, then its hint and everyday words. */
export function findCategories<T extends { id: string; name: string }>(
  all: T[],
  query: string,
): T[] {
  const q = query.trim().toLowerCase();
  if (!q) return all;
  const rank = (c: T): number => {
    const name = c.name.toLowerCase();
    if (name.startsWith(q)) return 0;
    if (name.split(/[\s/&]+/).some((w) => w.startsWith(q))) return 1;
    const words =
      `${CATEGORY_HINT[c.id] ?? ""} ${(CATEGORY_WORDS[c.id] ?? []).join(" ")}`.toLowerCase();
    if (words.split(/[\s,]+/).some((w) => w.startsWith(q))) return 2;
    if (name.includes(q)) return 3;
    return 9;
  };
  return all
    .map((c, i) => ({ c, i, r: rank(c) }))
    .filter((x) => x.r < 9)
    .sort((a, b) => a.r - b.r || a.i - b.i)
    .map((x) => x.c);
}
