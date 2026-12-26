import { readFileSync } from "node:fs";
import { Clock } from "./clock.js";
import {
  parseRate18, parseTokenAmount, parseUnixSeconds,
  type ContractId, type MarketContextNeeds, type MarketContextSource, type PerpMarketSnapshot,
  type RunMode, type SidePair, type SpotQuote, type UnixSeconds,
} from "./domain.js";
import { MAINNET_MARKET, ReadOnlyRpc } from "./mainnet.js";
import { PacedReading } from "./paced-reading.js";
import { decimalToPrice18, HORIZON_XLM_USDC_ORDERBOOK_URL, parseHorizonOrderBook } from "./prices/index.js";
import { RpcHttpError } from "./stellar.js";

const ALL_NEEDS: MarketContextNeeds = { spot: true, perp: true };

interface MarketData {
  funding_rate: bigint | string;
  notional: SidePair<bigint | string>;
  tokens: SidePair<bigint | string>;
  accrued_at: bigint | number;
}
interface Config {
  funding_min: bigint | string;
  borrow_rate: bigint | string;
  increased_borrow_rate: bigint | string;
}

function snapshot(market: ContractId, network: PerpMarketSnapshot["network"], observedAt: UnixSeconds,
  data: MarketData, config: Config): PerpMarketSnapshot {
  return {
    market, network, observedAt,
    accruedAt: parseUnixSeconds(Number(data.accrued_at)),
    fundingRate: parseRate18(data.funding_rate),
    fundingMin: parseRate18(config.funding_min),
    borrowRate: parseRate18(config.borrow_rate),
    increasedBorrowRate: parseRate18(config.increased_borrow_rate),
    notional: { long: parseTokenAmount(data.notional.long), short: parseTokenAmount(data.notional.short) },
    tokens: { long: BigInt(data.tokens.long), short: BigInt(data.tokens.short) },
  };
}

interface ContextOptions {
  market: ContractId;
  needs?: MarketContextNeeds;
  fetchFn?: typeof fetch;
  onError?: (err: unknown) => void;
  clock?: Clock;
}

function online(
  network: PerpMarketSnapshot["network"],
  { market, needs: defaultNeeds = ALL_NEEDS, fetchFn = fetch, onError, clock = new Clock() }: ContextOptions,
): MarketContextSource {
  const rpc = new ReadOnlyRpc(network, fetchFn);
  const spot = new PacedReading<SpotQuote>(clock);
  const perp = new PacedReading<PerpMarketSnapshot>(clock);
  async function latestOf<T extends SpotQuote | PerpMarketSnapshot>(
    reading: PacedReading<T>, read: () => Promise<T>,
  ): Promise<T | null> {
    if (!reading.due) return reading.current();
    return reading.refresh(read).catch((err) => {
      onError?.(err);
      return reading.current();
    });
  }
  return {
    async latest(tick, needs = defaultNeeds) {
      const observedAt = clock.now();
      const [spotQuote, perpSnapshot] = await Promise.all([
        needs.spot ? latestOf(spot, async () => {
          const res = await fetchFn(HORIZON_XLM_USDC_ORDERBOOK_URL, { signal: AbortSignal.timeout(4000) });
          if (!res.ok) throw new RpcHttpError(res.status, `SDEX order book HTTP ${res.status}`);
          const { bid, ask } = parseHorizonOrderBook(await res.json(), tick.feedId, observedAt);
          return { venue: "sdex", observedAt, bid, ask };
        }) : null,
        needs.perp ? latestOf(perp, async () => {
          const [data, config] = await Promise.all([
            rpc.simulate(market, "get_market_data"), rpc.simulate(market, "get_config"),
          ]);
          return snapshot(market, network, observedAt, data, config);
        }) : null,
      ]);
      return { spot: spotQuote, perp: perpSnapshot };
    },
  };
}

function replay({ market, needs: defaultNeeds = ALL_NEEDS }: ContextOptions): MarketContextSource {
  const { buckets, endTime } = JSON.parse(readFileSync(new URL("../fixtures/xlm-sdex-1m.json", import.meta.url), "utf8")) as {
    buckets: { time: number; avg: string }[]; endTime: string;
  };
  const path = JSON.parse(readFileSync(new URL("../fixtures/zenex-perp-path.json", import.meta.url), "utf8")) as
    Config & { steps: (Omit<MarketData, "accrued_at"> & { time: number })[] };
  const end = Date.parse(endTime) / 1000;
  const quotes = buckets.reverse();
  const steps = path.steps.reverse();
  return {
    async latest({ observedAt }, callNeeds) {
      const want = callNeeds ?? defaultNeeds;
      if (!want.spot && !want.perp) {
        return { spot: null, perp: null };
      }
      const bucket = want.spot ? quotes.find(row => row.time <= observedAt) : undefined;
      const step = want.perp ? steps.find(row => row.time <= observedAt) : undefined;
      const mid = bucket && decimalToPrice18(bucket.avg);
      const at = parseUnixSeconds(Math.min(end, observedAt));
      return {
        spot: bucket && mid ? { venue: "sdex", bid: mid, ask: mid, observedAt: parseUnixSeconds(bucket.time) } : null,
        perp: step ? { ...snapshot(market, "mainnet", at, { ...step, accrued_at: at }, path), synthetic: true } : null,
      };
    },
  };
}

export const MARKET_CONTEXT_SOURCES: Record<RunMode, (options: ContextOptions) => MarketContextSource> = {
  replay,
  paper: opts => online("testnet", opts),
  live: opts => online("testnet", opts),
  shadow: opts => online("mainnet", { ...opts, market: MAINNET_MARKET }),
};
