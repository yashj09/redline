import { price18ToNumber, tokenAmountToNumber } from "../lib/units";
import type { DecisionView } from "../lib/wire";
import { shortUsd, xlmPrice } from "../lib/money";

/** Something the Agent did by itself, in words a visitor knows. */
export interface Act {
  readonly id: string;
  readonly at: number;
  readonly did: string;
  readonly why: string;
  readonly trade: "bought" | "sold" | null;
}

type Reasons = readonly (readonly [inRationale: string, words: string])[];

const WHY_OPENED: Reasons = [
  ["uptrend", "The price was rising."],
  ["downtrend", "The price was falling."],
  ["break above", "A quiet price had jumped."],
  ["break below", "A quiet price had dropped."],
  ["net carry", "Other traders were paying it to hold this side."],
  ["rich perp", "Two markets disagreed on the price."],
  ["cheap perp", "Two markets disagreed on the price."],
  ["loan health", "The loan needed cover."],
  ["sent past the Agent's own checks", "You sent it past the agent\u2019s own checks."],
];

const WHY_CLOSED: Reasons = [
  ["mode=ReduceOnly", "It had hit its own brake."],
  ["reversal", "The price turned around."],
  ["trailing stop", "The jump had faded."],
  ["opposite channel", "The jump had faded."],
  ["funding flipped", "The fees had stopped paying."],
  ["low net carry", "The fees had stopped paying."],
  ["borrowing unknown", "The fees had stopped paying."],
  ["basis converged", "The gap had closed."],
  ["basis reversed", "The gap had flipped."],
  ["loan health recovered", "The loan was safe again."],
  ["no active loan", "The loan was gone."],
];

const WHY_CLOSING_ONLY: Reasons = [
  ["daily loss", "The loss went past its own brake."],
  ["drawdown", "The loss went past its own brake."],
];

const reason = (reasons: Reasons, rationale: string, otherwise: string): string =>
  reasons.find(([key]) => rationale.includes(key))?.[1] ?? otherwise;

type Told = Pick<Act, "did" | "why" | "trade">;

export const wasRefused = ({ verdictKind, txStatus }: DecisionView): boolean =>
  verdictKind === "blocked" || txStatus === "FAILED";

function told(decision: DecisionView): Told | null {
  const { intentKind, intentTo, intentSide, rationale, asked, fill } = decision;
  const price = xlmPrice(price18ToNumber(fill?.price ?? decision.price));
  const size = fill?.notional ?? asked;
  const amount = size === undefined ? "some" : shortUsd(tokenAmountToNumber(size));

  if (intentKind === "hold") return null;
  if (wasRefused(decision)) {
    return intentKind === "open"
      ? { did: `Tried a ${amount} trade and was refused.`, why: "It was outside your rules.", trade: null }
      : null;
  }
  switch (intentKind) {
    case "open":
      return {
        did: intentSide === "short" ? `Bet ${amount} on XLM falling, at ${price}.` : `Bought ${amount} of XLM at ${price}.`,
        why: reason(WHY_OPENED, rationale, "Its strategy saw a chance."),
        trade: intentSide === "short" ? "sold" : "bought",
      };
    case "reduce":
      return {
        did: intentSide === "short" ? `Closed its ${amount} bet at ${price}.` : `Sold ${amount} of XLM at ${price}.`,
        why: reason(WHY_CLOSED, rationale, "Its strategy was done with the trade."),
        trade: intentSide === "short" ? "bought" : "sold",
      };
    case "set-mode":
      if (intentTo === "ReduceOnly") {
        return {
          did: "Switched itself to closing only.",
          why: reason(WHY_CLOSING_ONLY, rationale, "Its own rules told it to."),
          trade: null,
        };
      }
      if (intentTo === "Stopped") return { did: "Locked itself.", why: "Only you can restart it.", trade: null };
      return { did: "Paused itself.", why: "The price stopped updating.", trade: null };
    case "supply-idle":
      return { did: `Lent out ${amount} it was not using.`, why: "Idle money earns interest.", trade: null };
    case "recall-idle":
      return { did: `Took back ${amount} it had lent out.`, why: "It needed the money.", trade: null };
    case "refinance":
      return { did: "Moved the loan to another pool.", why: "You allowed this route.", trade: null };
    default:
      return null;
  }
}

/** Null when the Agent decided to do nothing, which is most of the time. */
export function actOf(decision: DecisionView): Act | null {
  const words = told(decision);
  return words && { id: decision.id, at: decision.at, ...words };
}
