import {
  type CardLayout,
  moveCard,
  normalizeCards,
  saveCardLayout,
  useCardLayout,
} from "../../app/layout/cardLayout.ts";
import type { StackdDb } from "../../data/db.ts";

/** Home's cards, in their default order (owner decision, October 19, 2026: drag the ones you care
 * about into your own order and hide the rest). What the person set up (Budget, Jars, Split bills,
 * the challenge) comes right after This month, each a full card (owner, November 17, 2026); each
 * stays hidden until there's something to show. Streaks sits second, right after the money
 * (owner decision, November 19, 2026). What matters to you leads, the person's priorities in
 * their own order (owner, December 9, 2026); a layout saved before it gets it at the top too. */
export const HOME_CARDS = [
  ["priorities", "What matters to you", "Your priorities, in your order"],
  ["worth", "Your money", "What you're worth, and what needs a look"],
  ["kept", "This month", "Kept, with money in and out"],
  ["flow", "Money flow", "Where money in went, in one picture"],
  ["covered", "Covered until", "How long your money lasts, in days"],
  ["glance", "At a glance", "Overspending risk, till payday, debt-free"],
  ["paycheck", "Paycheck", "What landed and the next payday"],
  ["streak", "Streaks", "Your longest streak and the rest"],
  ["month_review", "Your month", "Last month at a glance, in week one"],
  ["checkin", "Goal check-in", "Your goals, on your schedule"],
  ["budget", "Budget", "On track or over, and what's left"],
  ["watch", "Watching", "What you watch against a monthly limit"],
  ["jars", "Jars", "Your top jars and their pace"],
  ["owed", "Split bills", "Who owes whom in your groups, if anyone"],
  ["challenge", "Challenge", "Your group challenge"],
  ["found", "Found in your statements", "Bills and pay to confirm"],
  ["inbox", "New entries", "What the bank brought in, to tick"],
  ["refunds", "Refunds", "Refunds back, or late"],
  ["where", "Where it went", "Spending by category"],
  ["aside", "Set aside", "This month's saving"],
  ["rainy", "Rainy day funds", "Small jars for car, home and medical surprises"],
  ["move", "Next move", "One thing worth doing now"],
  ["next30", "Next 30 days", "Safe to spend and your balance"],
  ["debt_free", "Debt payoff", "When your debts are paid off"],
  ["credit", "What lenders look at", "Your card habits, never a score"],
  ["sub_check", "Subscription check", "Still using it? Only when there's a question"],
  ["setup", "Make Qash yours", "Your next steps, if you want them"],
  ["recent", "Recent entries", "The latest money in and out"],
] as const;

export type HomeCardId = (typeof HOME_CARDS)[number][0];
export const DEFAULT_ORDER: HomeCardId[] = HOME_CARDS.map(([id]) => id);

/** Drawn in full for someone who hasn't chosen (owner, December 10, 2026: Your money and This
 * month stay full and visual; every other card starts short and opens in place with one tap). */
export const DEFAULT_FULL: HomeCardId[] = ["worth", "kept"];
/** Never short: Recent entries is a list in the side pane, not a card. */
export const NEVER_SHORT: HomeCardId[] = ["recent"];

export type HomeLayout = CardLayout<HomeCardId>;

const SCREEN = "home"; // settings key "home.layout", as since October 19, 2026

/** A saved layout made whole: unknown ids dropped, cards added since it was saved appended. */
export function normalizeLayout(raw: unknown): HomeLayout {
  return normalizeCards(raw, DEFAULT_ORDER, DEFAULT_FULL);
}

/** The saved layout (synced with the backup like other settings), or the default. */
export function useHomeLayout(): HomeLayout {
  return useCardLayout(SCREEN, HOME_CARDS, DEFAULT_FULL);
}

export async function saveHomeLayout(db: StackdDb, layout: HomeLayout): Promise<void> {
  await saveCardLayout(db, SCREEN, layout);
}

export { moveCard };
