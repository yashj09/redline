import { readFileSync } from "node:fs";
import {
  parseRate18, parseTokenAmount, parseUnixSeconds,
  type ContractId, type MarketContextSource, type PerpMarketSnapshot, type RunMode,
  type SidePair, type SpotQuote, type UnixSeconds,
} from "./domain.js";
import { MAINNET_MARKET, ReadOnlyRpc } from "./mainnet.js";
import { decimalToPrice18, HORIZON_XLM_USDC_ORDERBOOK_URL, parseHorizonOrderBook } from "./prices/index.js";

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
  fetchFn?: typeof fetch;
  onError?: (err: unknown) => void;
}

function online(network: PerpMarketSnapshot["network"], { market, fetchFn = fetch, onError }: ContextOptions): MarketContextSource {
  const rpc = new ReadOnlyRpc(network, fetchFn);
  let spot: SpotQuote | null = null;
  let perp: PerpMarketSnapshot | null = null;
  return {
    async latest(tick) {
      const observedAt = parseUnixSeconds(Math.floor(Date.now() / 1000));
      const readSpot = async () => {
        const res = await fetchFn(HORIZON_XLM_USDC_ORDERBOOK_URL, { signal: AbortSignal.timeout(4000) });
        if (!res.ok) throw new Error(`SDEX order book HTTP ${res.status}`);
        const { bid, ask } = parseHorizonOrderBook(await res.json(), tick.feedId, observedAt);
        spot = { venue: "sdex", observedAt, bid, ask };
      };
      const readPerp = async () => {
        const [data, config] = await Promise.all([
          rpc.simulate(market, "get_market_data"), rpc.simulate(market, "get_config"),
        ]);
        perp = snapshot(market, network, observedAt, data, config);
      };
      const results = await Promise.allSettled([readSpot(), readPerp()]);
      for (const result of results) if (result.status === "rejected") onError?.(result.reason);
      return { spot, perp };
    },
  };
}

function replay({ market }: ContextOptions): MarketContextSource {
  const { buckets, endTime } = JSON.parse(readFileSync(new URL("../fixtures/xlm-sdex-1m.json", import.meta.url), "utf8")) as {
    buckets: { time: number; close: string }[]; endTime: string;
  };
  const path = JSON.parse(readFileSync(new URL("../fixtures/zenex-perp-path.json", import.meta.url), "utf8")) as
    Config & { steps: (Omit<MarketData, "accrued_at"> & { time: number })[] };
  const end = Date.parse(endTime) / 1000;
  const quotes = buckets.reverse();
  const steps = path.steps.reverse();
  return {
    async latest({ observedAt }) {
      const bucket = quotes.find(row => row.time <= observedAt);
      const step = steps.find(row => row.time <= observedAt);
      const mid = bucket && decimalToPrice18(bucket.close);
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
