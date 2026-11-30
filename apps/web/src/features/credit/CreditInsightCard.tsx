import { InsightCard } from "../insights/InsightCard.tsx";
import { habitLines, habitsWord } from "./CreditHabits.tsx";
import { DueDots } from "./CreditPictures.tsx";
import { leadCard, useCreditCards } from "./useCreditCards.ts";

/**
 * The lead card's credit habits as one card: the word, the first line, the due-date dots and the
 * rest of the lines. Insights shows it as "Credit habits"; Home as "What lenders look at" (owner,
 * November 30, 2026: what drives a score, never a score). Hidden with no credit card account.
 */
export function CreditHabitsInsight({ asOf, title }: { asOf: string; title: string }) {
  const cards = useCreditCards(asOf);
  if (!cards || cards.length === 0) return null;
  const lead = leadCard(cards);
  return (
    <InsightCard
      title={title}
      to="/credit-habits"
      word={habitsWord(lead?.habits ?? null)}
      line={
        lead?.habits
          ? (habitLines(lead.habits, lead.guideBps)[0] ?? "Nothing due yet")
          : "Set a payment due day to start"
      }
    >
      {lead?.habits ? (
        <>
          <DueDots habits={lead.habits} compact />
          <span className="inout__legend">
            {habitLines(lead.habits, lead.guideBps)
              .slice(1)
              .map((l) => (
                <span key={l}>{l}</span>
              ))}
          </span>
        </>
      ) : null}
    </InsightCard>
  );
}
