import type { BillingOut } from "./billing.ts";

/** Why a plan ended, from the server's `ended` (the same rule as the ended email; invariant 73). */
export type EndReason = NonNullable<BillingOut["ended"]>;

/**
 * The Plan screen's notice for a lapsed account: a headline in the ended email's own words and
 * what the person can do. `offer` is false when this inbox can't buy again.
 */
export function endNotice(
  reason: EndReason | null | undefined,
  until: string,
  shared: boolean,
): { title: string; body: string; stays: string; offer: boolean } {
  const stays = `Your account stays open until ${until}. After that, this device keeps your data. It stays until you decide.`;
  const ours = shared ? "Your shared" : "Your";
  switch (reason) {
    case "trial":
      return {
        title: `${ours} trial has wrapped up`,
        body: "Thanks for trying Qash. Pick a plan below to keep going. Or download your data.",
        stays,
        offer: true,
      };
    case "founding":
      return {
        title: `${shared ? "Your household's" : "Your"} Founding membership has ended`,
        body: "Thank you for being here from the start. Pick a plan below to keep going. Or download your data.",
        stays,
        offer: true,
      };
    case "cover_ended":
      return {
        title: "Your household's plan no longer covers you",
        body: "You're no longer in that household. Pick a plan of your own below. Or download your data.",
        stays,
        offer: true,
      };
    case "cover_switched":
      return {
        title: "Your household's plan no longer covers you",
        body: "The shared plan changed to one without household. Pick a plan of your own below. Or download your data.",
        stays,
        offer: true,
      };
    case "holder_lost":
      return {
        title: "The plan that covered you has ended",
        body: "Pick a plan of your own below. Or download your data.",
        stays,
        offer: true,
      };
    case "payment_returned":
      return {
        title: "Your plan has ended",
        body: "We refunded the payment your bank flagged. Your plan has ended. This account can't buy a new plan.",
        stays,
        offer: false,
      };
    default:
      return {
        title: `${ours} plan has wrapped up`,
        body: "Thanks for using Qash. Pick a plan below to keep going. Or download your data.",
        stays,
        offer: true,
      };
  }
}
