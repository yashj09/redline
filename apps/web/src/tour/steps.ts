import type { Config, DriveStep, Popover } from "driver.js";
import { TOO_MUCH, type Ask } from "@/app/ask";
import { shortUsd } from "@/lib/money";

export const ASK_STEP = 0;
const ANSWER_STEP = 1;

const at = (area: string): string => `[data-area="${area}"]`;

/** Three steps. The first asks the real contract, so that the second can show its answer. */
export const tourSteps = (): DriveStep[] => [
  {
    element: at("status"),
    popover: {
      title: "Look here first.",
      description: "It says what is going on, and the blue button is always what to do next. Send one order that is too big, and watch the red line.",
      nextBtnText: `Test a ${shortUsd(TOO_MUCH)} order`,
      side: "bottom",
      align: "start",
    },
  },
  { element: at("status"), popover: { side: "bottom", align: "start" } },
  {
    element: at("account"),
    popover: {
      title: "Your money is here.",
      description: "What it holds, what it made, and why the agent trades. The Strategy tab starts an agent with a limit of your own.",
      side: "left",
      align: "center",
    },
  },
];

const TESTS = "Two safety tests are left. Brake crashes the market, and Silence cuts the agent off. Follow the money through both.";

/** What the contract has just answered. Without an answer there is no verdict. */
export function answerPopover({ answer }: Extract<Ask, { kind: "answered" }>): Pick<Popover, "title" | "description"> {
  switch (answer.kind) {
    case "refused":
      return { title: "A real contract said no.", description: `That answer came from Stellar testnet, not from this page. ${TESTS}` };
    case "within-limits":
      return { title: "A real contract said yes.", description: `That was inside the limit. One cent past it, the answer is no. ${TESTS}` };
    case "unavailable":
      return { title: "No answer this time.", description: `${answer.reason}. The link in the panel shows a ${shortUsd(TOO_MUCH)} order it refused earlier. ${TESTS}` };
  }
}

export function withAnswer(steps: Config["steps"], ask: Extract<Ask, { kind: "answered" }>): void {
  const step = steps?.[ANSWER_STEP];
  if (step) step.popover = { ...step.popover, ...answerPopover(ask) };
}
