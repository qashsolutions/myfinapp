import { InsightCard } from "../insights/InsightCard.tsx";
import { useAgeOfMoney } from "./useAgeOfMoney.ts";

/**
 * The Insights card (INSIGHT_CARDS "age"): your money's age in days, Up / Down against 30 days
 * ago, and one way to grow it. Hidden until there's a reading.
 */
export function AgeOfMoneyCard({ today }: { today: string }) {
  const age = useAgeOfMoney(today);
  if (!age) return null;
  const change = age.before === null ? null : age.days - age.before;
  const word = change === null ? "Building" : change > 0 ? "Up" : change < 0 ? "Down" : "Steady";
  return (
    <InsightCard
      title="Age of money"
      to="/what-if?lever=payday"
      word={word}
      line={`Your money is ${age.days} ${age.days === 1 ? "day" : "days"} old${
        change ? ` · ${change > 0 ? "up" : "down"} ${Math.abs(change)}` : ""
      }`}
      next={{ lead: "Grow it", text: "Set some aside each payday", to: "/what-if?lever=payday" }}
    />
  );
}
