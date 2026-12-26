import { usd } from "../stage/money";

interface Situation {
  readonly live: boolean;
  /** What the owner's wallet holds, when known. */
  readonly wallet: number | null;
}

/** The account is ended, but its money has not left it. */
export class MoneyStillInside extends Error {
  constructor(cause: unknown) {
    super(messageOf(cause), { cause });
  }
}

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));
const NOT_APPROVED = /declin|reject|denied|user closed|closed the modal|cancel/i;

type Reply = string | ((situation: Situation) => string);

const noMoney = ({ live, wallet }: Situation): string => {
  const has = wallet === null ? "" : ` It has ${usd(wallet)}.`;
  return `Your wallet doesn\u2019t have that much USDC.${has} Put in less${live ? ", or add testnet USDC to it first" : ""}.`;
};

/** First match wins. Each reply says what to do next. */
const REPLIES: readonly (readonly [RegExp, Reply])[] = [
  [/token contract #10\b|not enough balance|insufficient paper owner/i, noMoney],
  [/no trustline|trustline entry is missing/i, "Your wallet can\u2019t hold testnet USDC yet. Add the USDC asset to it, then try again."],
  [/#721\b/, "A trade can\u2019t be sold in its first 30 seconds. Wait a moment, then try again."],
  [/#14\b/, "That is more than the agent can hand over right now, because some of it is behind the open trade. Take less, or take everything."],
  [/#11\b.*NotUnwindable|not unwindable/i, "Nobody can close it yet, because it is still checking in. Stop its check-ins first."],
  [/#3\b.*NotActive/, "This agent is already closed. Set up a new one."],
  [/#12\b/, "Those rules don\u2019t work together. Check the amounts and the end date."],
  [/#1[67]\b/, "The loan has changed since this page read it. Reload the page and look again."],
  [/#20\b|debt has grown/i, "The loan grew while you were deciding. Check it again, then move it."],
  [/#74[01]\b/, "The signed price was too old by the time it arrived. Try again."],
  [/#714\b/, "The market is full right now. Try again in a few minutes."],
  [/another Owner/i, "This agent belongs to another wallet. Connect that wallet, then try again."],
  [/demo wallet owns/i, "This demo wallet still owns an agent. Take its money out first, then make a new one."],
  [/No owner connected/i, "Connect a wallet first, then try again."],
  [/changing strategy/i, "It has a trade open. Change how it trades once that is sold."],
  [NOT_APPROVED, "You didn\u2019t approve it in your wallet, so nothing was sent. Try again when you\u2019re ready."],
  [/friendbot/i, "The testnet faucet isn\u2019t answering. Wait a minute, then try again."],
  [/failed to fetch|networkerror|load failed|HTTP 50\d|timed? ?out|transient|unexpected end of JSON|invalid JSON/i, ({ live }) =>
    live ? "No answer from the agent or from testnet. Check that both are up, then try again." : "No answer. Check your connection, then try again."],
];

export function plainError(error: unknown, situation: Situation): string {
  const text = messageOf(error);
  if (error instanceof MoneyStillInside) {
    const why = NOT_APPROVED.test(text) ? "You didn\u2019t approve the last step." : plainError(error.cause, situation);
    return `The agent is stopped for good, but the money is still in the account. ${why} Finish taking it out when you\u2019re ready.`;
  }
  const reply = REPLIES.find(([pattern]) => pattern.test(text))?.[1];
  if (reply) return typeof reply === "string" ? reply : reply(situation);
  return `That didn\u2019t work. Try again in a moment. The reason given was \u201c${text.slice(0, 160)}\u201d.`;
}
