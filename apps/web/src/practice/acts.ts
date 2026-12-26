import { price18ToNumber, type DecisionView } from "../lib/wire";
import { shortUsd, xlmPrice } from "../stage/money";

/** Something the Agent did by itself, in words a visitor knows. */
export interface Act {
  readonly id: string;
  readonly at: number;
  readonly did: string;
  readonly why: string;
  readonly trade: "bought" | "sold" | null;
}

const AMOUNT = /(\d+(?:\.\d+)?) USDC/;

function amountOf(decision: DecisionView): string {
  const amount = AMOUNT.exec(decision.intentSummary)?.[1];
  return amount ? shortUsd(Number(amount)) : "some";
}

function whyOpened(rationale: string): string {
  if (rationale.includes("uptrend")) return "The price was rising.";
  if (rationale.includes("downtrend")) return "The price was falling.";
  if (rationale.includes("loan health")) return "The loan needed cover.";
  return "Its strategy saw a chance.";
}

function whySold(rationale: string): string {
  if (rationale.includes("mode=ReduceOnly")) return "It had hit its own brake.";
  if (rationale.includes("reversal")) return "The price turned around.";
  return "Its strategy was done with the trade.";
}

function whyClosingOnly(rationale: string): string {
  return rationale.includes("daily loss") || rationale.includes("drawdown")
    ? "The loss went past its own brake."
    : "Its own rules told it to.";
}

type Told = Pick<Act, "did" | "why" | "trade">;

function told(decision: DecisionView): Told | null {
  const { intentKind, intentSummary, rationale } = decision;
  const price = xlmPrice(price18ToNumber(decision.price));
  const amount = amountOf(decision);

  if (intentKind === "hold") return null;
  if (decision.verdictKind === "blocked" || decision.txStatus === "FAILED") {
    return intentKind === "open"
      ? { did: `Tried a ${amount} trade and was refused.`, why: "It was outside your rules.", trade: null }
      : null;
  }
  switch (intentKind) {
    case "open": {
      const short = intentSummary.includes(" short ");
      return {
        did: `${short ? "Sold" : "Bought"} ${amount} of XLM at ${price}.`,
        why: whyOpened(rationale),
        trade: short ? "sold" : "bought",
      };
    }
    case "reduce":
      return {
        did: intentSummary.endsWith("long all") ? `Sold everything at ${price}.` : `Closed a trade at ${price}.`,
        why: whySold(rationale),
        trade: "sold",
      };
    case "set-mode":
      if (intentSummary.includes("ReduceOnly")) {
        return { did: "Switched itself to closing only.", why: whyClosingOnly(rationale), trade: null };
      }
      if (intentSummary.includes("Stopped")) {
        return { did: "Locked itself.", why: "Only you can restart it.", trade: null };
      }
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
