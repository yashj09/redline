import type { Account } from "./account";
import { thoughtOf } from "./agent-numbers";
import { isEmpty } from "./account-words";
import type { DecisionView } from "../lib/wire";

export interface Doing {
  readonly title: string;
  readonly text: string;
  readonly tone: "gain" | "brake" | "muted";
}

const WORDS: Partial<Readonly<Record<Account["status"], (account: Account) => Doing>>> = {
  closed: () => ({ tone: "muted", title: "Account closed", text: "The agent has stopped for good. The balance went to your wallet." }),
  quiet: () => ({ tone: "muted", title: "No check-ins", text: "The agent is offline. It can\u2019t place orders." }),
  locked: ({ inMarket }) => ({ tone: "brake", title: "Trading is off", text: `${inMarket > 0 ? "Its trade is still open." : "Nothing is in the market."} It can\u2019t buy until you restart it.` }),
  stopped: (account) => ({ tone: "muted", title: "Trading is off", text: isEmpty(account) ? "There is no money to trade with." : "You stopped it. It can\u2019t trade until you start it." }),
  paused: () => ({ tone: "brake", title: "Paused", text: "The price stopped updating." }),
  expired: () => ({ tone: "brake", title: "Trading is off", text: "The time you gave it is up." }),
  error: () => ({ tone: "brake", title: "Not running", text: "It stopped with an error, so it decides nothing." }),
  ended: () => ({ tone: "brake", title: "Closing", text: "Nothing new can open." }),
};

/** What the agent is doing and why, in a line or two. */
export function doingOf(account: Account, latest: DecisionView | null): Doing {
  const words = WORDS[account.status]?.(account);
  if (words) return words;
  const { row } = account;
  const held = row.position?.side ?? null;
  if (account.status === "closing-only") {
    return { tone: "brake", title: "Closing only", text: held ? "It is past its brake. It can sell its trade, and it can\u2019t buy." : "It sold its trade, and is about to lock itself." };
  }
  if (!latest) return { tone: "muted", title: "Reading the price", text: "It needs a first price before it decides anything." };
  const { word, why, numbers } = thoughtOf(latest, row.strategyKind, held);
  const signal = numbers.find(({ note }) => note);
  const because = signal ? ` Its ${signal.name} is ${signal.value}. It ${signal.note}.` : "";
  switch (word) {
    case "HOLD":
      return { tone: "gain", title: `Holding ${held ?? "a trade"}`, text: `${why}${because}` };
    case "WAIT":
      return { tone: "muted", title: "Waiting to trade", text: `${why}${because}` };
    default:
      return { tone: word === "BLOCKED" || word === "OFF" ? "brake" : "gain", title: ACTIONS[word], text: why };
  }
}

const ACTIONS = {
  BUY: "Buying", SELL: "Selling", SHORT: "Shorting", CLOSE: "Closing its short", BLOCKED: "Refused", OFF: "Trading is off",
} as const;
