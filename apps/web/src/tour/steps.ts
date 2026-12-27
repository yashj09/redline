import type { Config, DriveStep, Popover } from "driver.js";
import { ASKED_LIMIT, askWords, TOO_MUCH, type Ask } from "@/app/ask";
import { shortUsd, usd } from "@/lib/money";

export const ASK_STEP = 0;
const ANSWER_STEP = 1;

interface Situation {
  readonly limit: number;
  readonly live: boolean;
}

const at = (area: string): string => `[data-area="${area}"]`;
/** The drills are beside the headline on a screen, and under the limit on a phone. */
const drills = (): Element =>
  [...document.querySelectorAll('[aria-label="Try to break it"]')].find((group) => group.getClientRects().length > 0) ?? document.body;

/** Five steps. The first asks the real contract, so that the second can show its answer. */
export function tourSteps({ limit, live }: Situation): DriveStep[] {
  return [
    {
      element: at("limit"),
      popover: {
        title: "Your agent has a limit.",
        description: `It may have ${shortUsd(limit)} in the market, and no more. Ask a real contract on Stellar testnet${limit === ASKED_LIMIT ? "" : ` with a ${shortUsd(ASKED_LIMIT)} limit`} for ${shortUsd(TOO_MUCH)}, and see what it says.`,
        nextBtnText: `Ask for ${shortUsd(TOO_MUCH)}`,
        side: "left",
        align: "center",
      },
    },
    { element: at("limit"), popover: { side: "left", align: "center" } },
    {
      element: at("agent"),
      popover: {
        title: "It trades on its own.",
        description: "It reads the price every 5 seconds and compares these numbers. Then it buys, sells or waits. Fixed rules decide every trade.",
        side: "left",
        align: "end",
      },
    },
    {
      element: at("risk"),
      popover: {
        title: "Two things stop it.",
        description: "What says CONTRACT, the agent can’t get around. The loss brake is the agent’s own, and a fast market can overshoot it.",
        side: "left",
        align: "center",
      },
    },
    {
      element: drills,
      popover: {
        title: "Now try to hurt it.",
        description: live
          ? "Crash the market or kill the agent, and follow the money. These are real testnet trades. Strategy sets up another agent with your own limit."
          : "Crash the market or kill the agent, and follow the money. When you are ready, Strategy starts an agent with your own limit.",
        side: "bottom",
        align: "end",
      },
    },
  ];
}

/** What the contract has just answered. Without an answer there is no verdict. */
export function answerPopover(ask: Extract<Ask, { kind: "answered" }>): Pick<Popover, "title" | "description"> {
  const { tone, lines } = askWords(ask);
  if (tone === "refused") {
    return {
      title: "The contract said no.",
      description: `${lines.join(" ")} The agent gets the same answer, however sure it is of a trade.`,
    };
  }
  return tone === "fine"
    ? { title: "The contract said yes.", description: `${usd(ask.amount)} is inside the limit. One cent past it, the answer is no.` }
    : { title: "No answer this time.", description: `${lines[0]} The panel links to a ${shortUsd(TOO_MUCH)} trade that the contract refused earlier.` };
}

export function withAnswer(steps: Config["steps"], ask: Extract<Ask, { kind: "answered" }>): void {
  const step = steps?.[ANSWER_STEP];
  if (step) step.popover = { ...step.popover, ...answerPopover(ask) };
}
