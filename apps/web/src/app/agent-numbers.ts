import { price18ToNumber } from "../lib/units";
import type { DecisionView, Side } from "../lib/wire";
import { signedBps, xlmPrice } from "../lib/money";

/** The Trend Follower's own thresholds, in basis points between its two averages. */
export const TREND = { buyAt: 12, sellAt: -6 } as const;
export const BASIS = { tradeAt: 40, closeAt: 8 } as const;

export interface AgentNumber {
  readonly name: string;
  readonly value: string;
  /** What the number has to reach. */
  readonly note?: string;
}

export interface AgentThought {
  readonly numbers: readonly AgentNumber[];
  readonly word: "HOLD" | "WAIT" | "BUY" | "SELL" | "SHORT" | "CLOSE" | "BLOCKED" | "OFF";
  /** The decision in one plain sentence. */
  readonly why: string;
  /** The one number worth a line in the log. */
  readonly headline: string;
}

/** For a decision whose note holds no number to explain it. */
const STILL = "Its reason to hold still stands.";

const NUMBER = "(-?\\d+(?:\\.\\d+)?)";
const read = (rationale: string, name: string): number | null => {
  const found = new RegExp(`(?:^|[\\s(])${name}=\\$?${NUMBER}`).exec(rationale)?.[1];
  return found === undefined ? null : Number(found);
};

type Reader = (rationale: string, held: Side | null, price: number) => {
  readonly numbers: readonly AgentNumber[];
  /** Why it holds, or why it waits. */
  readonly holding: string;
  readonly waiting: string;
  readonly headline: string;
};

const trend: Reader = (rationale, held) => {
  const [fast, slow, spread] = [read(rationale, "fast"), read(rationale, "slow"), read(rationale, "spread")];
  const warming = /warmup (\d+)\/(\d+)/.exec(rationale);
  const numbers: AgentNumber[] = [
    ...(fast === null ? [] : [{ name: "fast avg", value: xlmPrice(fast) }]),
    ...(slow === null ? [] : [{ name: "slow avg", value: xlmPrice(slow) }]),
    ...(spread === null
      ? []
      : [{
          name: "spread",
          value: signedBps(spread),
          note: held ? `sells at ${signedBps(TREND.sellAt)}` : `buys at ${signedBps(TREND.buyAt)}`,
        }]),
  ];
  return {
    numbers,
    holding: spread === null || spread > 0 ? "The price is still rising." : "The rise has slowed.",
    waiting: warming ? `It is reading its first prices, ${warming[1]} of ${warming[2]}.` : "The price isn\u2019t rising fast enough.",
    headline: spread === null ? "" : `spread ${signedBps(spread)}`,
  };
};

const breakout: Reader = (rationale, held, price) => {
  const [, fast, slow] = /vol=([\d.]+)\/([\d.]+)bps/.exec(rationale) ?? [];
  const times = read(rationale, "k");
  const [, seen, needed] = /warmup (\d+)\/(\d+)/.exec(rationale) ?? [];
  if (!fast || !slow) {
    return {
      numbers: [{ name: "price", value: xlmPrice(price) }, ...(seen ? [{ name: "prices read", value: `${seen} of ${needed}` }] : [])],
      holding: STILL,
      waiting: "It is learning what a quiet price looks like.",
      headline: seen ? `${seen} of ${needed} prices read` : "",
    };
  }
  const quiet = Number(slow);
  const jump = quiet === 0 ? 0 : Number(fast) / quiet;
  return {
    numbers: [
      { name: "moves now", value: `${Number(fast).toFixed(1)} bps` },
      { name: "usual", value: `${quiet.toFixed(1)} bps` },
      { name: "jump", value: `${jump.toFixed(1)}x`, note: held ? "" : `trades above ${times ?? 1.4}x` },
    ],
    holding: "The jump is still going.",
    waiting: rationale.includes("inside channel") ? "The price moves fast, but inside its usual range." : "The price is quiet.",
    headline: `moves ${jump.toFixed(1)}x the usual`,
  };
};

const basis: Reader = (rationale, held, price) => {
  const gap = read(rationale, "basis");
  if (gap === null) {
    return {
      numbers: [{ name: "price", value: xlmPrice(price) }],
      holding: STILL,
      waiting: "It has no SDEX price to compare with.",
      headline: "no SDEX price",
    };
  }
  return {
    numbers: [
      { name: "perp", value: xlmPrice(price) },
      { name: "SDEX spot", value: xlmPrice(price / (1 + gap / 10_000)) },
      {
        name: "gap",
        value: signedBps(gap),
        note: held ? `closes within ${BASIS.closeAt} bps` : `trades past ${BASIS.tradeAt} bps`,
      },
    ],
    holding: "The gap has not closed yet.",
    waiting: "The gap is too small.",
    headline: `gap ${signedBps(gap)}`,
  };
};

const carry: Reader = (rationale, _, price) => {
  const [, side, apr] = new RegExp(`(long|short) funding=${NUMBER}bps APR`).exec(rationale) ?? [];
  const yearly = apr === undefined ? null : `${(Number(apr) / 100).toFixed(2)}% a year`;
  return {
    numbers: [
      { name: "price", value: xlmPrice(price) },
      { name: "funding", value: yearly ? `${yearly} for ${side}s` : "none to read", note: yearly ? "trades above 10%" : "" },
    ],
    holding: "It is still being paid.",
    waiting: /missing perp|unknown funding|stale perp/.test(rationale) ? "There are no payments between traders to collect." : "The payments are too small.",
    headline: yearly ? `funding ${yearly}` : "no funding to collect",
  };
};

const hedge: Reader = (rationale, held, price) => {
  const [health, trigger, release] = [read(rationale, "health"), read(rationale, "trigger"), read(rationale, "release")];
  const covered = read(rationale, "covered");
  if (health === null) {
    return {
      numbers: [{ name: "price", value: xlmPrice(price) }, { name: "loan", value: "none" }],
      holding: STILL,
      waiting: "There is no loan to protect.",
      headline: "no loan to protect",
    };
  }
  return {
    numbers: [
      { name: "loan health", value: health.toFixed(2), note: held ? `closes above ${release}` : `shorts below ${trigger}` },
      { name: "price", value: xlmPrice(price) },
      ...(covered === null ? [] : [{ name: "covered", value: `${covered}%` }]),
    ],
    holding: "It covers the loan.",
    waiting: "The loan is safe.",
    headline: `loan health ${health.toFixed(2)}`,
  };
};

const READERS: Readonly<Record<string, Reader>> = { trend, breakout, basis, carry, hedge };

function decided({ intentKind, intentSide, intentTo, verdictKind, txStatus, rationale }: DecisionView, held: Side | null, words: ReturnType<Reader>): Pick<AgentThought, "word" | "why"> {
  if (intentKind === "open" && (verdictKind === "blocked" || txStatus === "FAILED")) return { word: "BLOCKED", why: "It asked, and the answer was no." };
  if (intentKind === "open") return intentSide === "short" ? { word: "SHORT", why: "The price is falling." } : { word: "BUY", why: "The price is rising." };
  if (intentKind === "reduce") return intentSide === "short" ? { word: "CLOSE", why: "The reason for the trade is gone." } : { word: "SELL", why: "The reason for the trade is gone." };
  if (intentKind === "set-mode") return { word: "OFF", why: intentTo === "ReduceOnly" ? "It is past its brake, so it can only sell." : "It stopped itself." };
  if (/mode=(Stopped|Paused)/.test(rationale)) return { word: "OFF", why: rationale.includes("Paused") ? "It is paused, because the price stopped." : "It is locked. Only you can restart it." };
  if (rationale.includes("mode=ReduceOnly")) return { word: "OFF", why: "It can only sell now." };
  if (rationale.includes("position locked until")) return { word: "HOLD", why: "The trade is too new to sell." };
  return held ? { word: "HOLD", why: words.holding } : { word: "WAIT", why: words.waiting };
}

/** The numbers behind a decision, out of the agent's own note about it. Nothing here is worked out again. */
export function thoughtOf(decision: DecisionView, strategy: string, held: Side | null): AgentThought {
  const { rationale } = decision;
  const price = price18ToNumber(decision.price);
  const reader = READERS[strategy] ?? (() => ({ numbers: [{ name: "price", value: xlmPrice(price) }], holding: "", waiting: "", headline: "" }));
  const words = reader(rationale, held, price);
  return { numbers: words.numbers.map(tidy), headline: words.headline, ...decided(decision, held, words) };
}

const tidy = ({ name, value, note }: AgentNumber): AgentNumber => (note ? { name, value, note } : { name, value });
