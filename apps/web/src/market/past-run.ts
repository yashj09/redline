import "../hosted/globals";
import {
  computeEquity,
  parseAccountId,
  parseBps,
  parseContractId,
  parseFeedId,
  parseLedgerSeq,
  parseTokenAmount,
  ReplayPriceSource,
  Runner,
  SimulatedVenueAdapter,
  STRATEGIES,
  type Decision,
  type Mandate,
  type StrategyKind,
} from "@redline/core";
import deployment from "../../../../deployments/testnet.json";
import { limitsOf, type Draft } from "../app/rules";
import type { Candle } from "./candles";
import type { Mark } from "./chart-layout";

const NOBODY = parseAccountId("GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF");
const MARKET = parseContractId(deployment.contracts.market);
const FEED = parseFeedId(deployment.feedId);
const VENUE = { kind: "perp", market: MARKET, feedId: FEED, symbol: "XLM-USD" } as const;
const USUAL_DEPOSIT = 20;

export interface PastRun {
  /** Dollars made or lost, with fees, and with any trade still open at its last price. */
  readonly result: number;
  readonly trades: number;
  readonly marks: readonly Mark[];
  readonly braked: boolean;
}

export type PastAnswer =
  | { readonly kind: "ran"; readonly run: PastRun }
  | { readonly kind: "cannot"; readonly why: string };

/** Strategies that need more than a price cannot run on candles. */
const MISSING: Readonly<Record<string, string>> = {
  basis: "It compares two markets, and these past prices hold only one of them.",
  carry: "It needs past payments between traders, and Horizon has none.",
  hedge: "It protects a loan, and past prices hold no loan.",
};

/** The Agent's own replay of candles: one price a minute, with a 0.1% spread. */
const replay = (candles: readonly Candle[]): ReplayPriceSource =>
  new ReplayPriceSource({
    fixture: {
      source: "horizon",
      symbol: "XLM-USDC",
      granularitySeconds: 60,
      startTime: "",
      endTime: "",
      candles: candles.map(({ at, open, high, low, close }) => ({ time: at, open, high, low, close, volume: 0 })),
    },
  });

function mandateFor(draft: Draft, strategy: StrategyKind): Mandate {
  const limits = limitsOf(draft, false);
  return {
    id: parseContractId(deployment.mandate.instances.liveCheck),
    owner: NOBODY,
    agent: NOBODY,
    token: parseContractId(deployment.token),
    router: parseContractId(deployment.contracts.router),
    strategy: STRATEGIES[strategy].create(MARKET).id,
    limits: {
      venues: [VENUE],
      maxOrderNotional: parseTokenAmount(limits.maxOrderNotional),
      maxPositionNotional: parseTokenAmount(limits.maxPositionNotional),
      maxLeverageBps: parseBps(limits.maxLeverageBps),
      expiresAtLedger: parseLedgerSeq(limits.expiresInLedgers),
      heartbeatLedgers: limits.heartbeatLedgers,
      unwindBounty: parseTokenAmount(limits.unwindBounty),
      loss: { maxDailyLoss: parseTokenAmount(limits.maxDailyLoss), maxDrawdownBps: parseBps(limits.maxDrawdownBps) },
    },
    mode: "Normal",
    lifecycle: "Active",
    lastHeartbeatLedger: parseLedgerSeq(1),
  };
}

function markOf({ at, intent, outcome }: Decision): Mark | null {
  if (outcome.kind !== "simulated" || (intent.kind !== "open" && intent.kind !== "reduce")) return null;
  const opens = intent.kind === "open";
  const buys = (intent.side === "long") === opens;
  return { at, side: buys ? "buy" : "sell", opens, amount: Number(outcome.fillNotional ?? 0n) / 1e7 };
}

/** The strategy's own code, the Agent's own loss brake and the practice venue, over prices that already happened. */
export async function runPast(candles: readonly Candle[], chosen: Draft): Promise<PastAnswer> {
  const why = MISSING[chosen.strategy];
  if (why) return { kind: "cannot", why };
  const strategy = chosen.strategy as StrategyKind;
  const draft = { ...chosen, deposit: chosen.deposit > 0 ? chosen.deposit : USUAL_DEPOSIT };
  const mandate = mandateFor(draft, strategy);
  const initialBalance = parseTokenAmount(BigInt(Math.round(draft.deposit * 1e7)));
  const venueAdapter = new SimulatedVenueAdapter({ venue: VENUE, initialBalance, initialMode: "Normal" });
  const priceSource = replay(candles);
  const decisions: Decision[] = [];
  await new Runner({
    runMode: "replay",
    mandate,
    venue: VENUE,
    strategy: STRATEGIES[strategy].create(MARKET),
    venueAdapter,
    initialSimulatedBalance: initialBalance,
    priceSource,
    contextSource: { latest: async () => ({ spot: null, perp: null }) },
    onDecision: (decision) => decisions.push(decision),
  }).run();

  const last = priceSource.ticksFor(FEED).at(-1);
  const equity = last ? computeEquity(venueAdapter.idleBalance, venueAdapter.held, last) : initialBalance;
  const marks = decisions.flatMap((decision) => markOf(decision) ?? []);
  return {
    kind: "ran",
    run: {
      result: Math.round(Number(equity - initialBalance) / 1e5) / 100,
      trades: marks.filter(({ opens }) => opens).length,
      marks,
      braked: venueAdapter.mode !== "Normal",
    },
  };
}
