import {
  parseBps,
  parseContractId,
  parseFeedId,
  parseLedgerSeq,
  parseTokenAmount,
  parseUnixSeconds,
  type Limits,
  type Mode,
  type Observation,
  type PositionView,
  type Venue,
} from "../domain.js";
import { decimalToPrice18 } from "../prices/decimal.js";

export const MARKET = parseContractId("CAJ3A5JMM223OKDKEHWCKX43JHNPEMMWW5UHYIKZOW4SYEPWP5LKH5XP");
const FEED = parseFeedId("000358cb12b1f5bbeca8b5b4666025a40b15520af1f82516ee2fb9a335055e9a");
export const VENUE: Extract<Venue, { kind: "perp" }> = {
  kind: "perp",
  market: MARKET,
  feedId: FEED,
  symbol: "XLM-USD",
};

export const LIMITS: Limits = {
  venues: [VENUE],
  maxOrderNotional: parseTokenAmount(200_000_000n),
  maxPositionNotional: parseTokenAmount(400_000_000n),
  maxLeverageBps: parseBps(50_000),
  expiresAtLedger: parseLedgerSeq(50_000),
  heartbeatLedgers: 60,
  unwindBounty: parseTokenAmount(1_000_000n),
  loss: {
    maxDailyLoss: parseTokenAmount(50_000_000n),
    maxDrawdownBps: parseBps(1_000),
  },
};

export function obs(priceStr: string, sec: number, positions: readonly PositionView[] = [], mode: Mode = "Normal"): Observation {
  const price = decimalToPrice18(priceStr);
  return {
    spot: null,
    perp: null,
    tick: {
      feedId: FEED,
      price,
      bid: price,
      ask: price,
      observedAt: parseUnixSeconds(sec),
      source: "replay",
    },
    positions,
    equity: parseTokenAmount(200_000_000n),
    mode,
  };
}
