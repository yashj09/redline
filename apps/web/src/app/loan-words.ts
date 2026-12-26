import { price18ToNumber, tokenAmountToNumber } from "../lib/units";
import type { FeedView, LoanRow } from "../lib/wire";
import { usd, xlmPrice } from "../lib/money";
import type { Account } from "./account";
import { GUARD } from "./rules";

export const yearly = (percent: number | null): string => (percent === null ? "an unknown rate" : `${percent.toFixed(2)}% a year`);

export const xlm = (stroops: bigint): string =>
  `${(Number(stroops) / 1e7).toLocaleString("en-US", { maximumFractionDigits: 0 })} XLM`;

/** Health falls with the price, in a straight line, and Blend may sell at 1. */
const priceAtHealth = (price: number, health: number, target: number): string => xlmPrice((price * target) / health);

export function loanTitle(loan: LoanRow, feed: FeedView | null): string {
  const worth = feed ? usd((Number(loan.collateralAmount) / 1e7) * price18ToNumber(feed.price)) : null;
  return `You owe ${usd(tokenAmountToNumber(loan.debt))}, backed by ${worth ? `${worth} of XLM` : xlm(loan.collateralAmount)}.`;
}

export function loanRisk(loan: LoanRow, { status, row }: Account, feed: FeedView | null): string {
  const { healthFeed, healthBlend, triggerHealth, hedgeCoveragePct } = loan;
  if (!feed || healthFeed === null) return "The price isn\u2019t in yet, so its safety is unknown.";
  const price = price18ToNumber(feed.price);
  const sold = `Near ${priceAtHealth(price, healthBlend ?? healthFeed, 1)}, Blend can sell your XLM.`;
  if (status === "closed") return `Nothing guards it any more, because its agent is closed. ${sold}`;
  if (row.strategyKind !== GUARD) return `Nothing guards it, because this agent trades another way. ${sold}`;
  if (hedgeCoveragePct > 0) {
    return `The agent is betting on XLM falling, which covers ${Math.round(hedgeCoveragePct)}% of it right now. ${sold}`;
  }
  return `If XLM falls to ${priceAtHealth(price, healthFeed, triggerHealth)}, the agent bets on it falling further, so the two cancel out. ${sold}`;
}
