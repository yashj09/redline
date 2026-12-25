import {
  parsePrice18,
  parseUnixSeconds,
  type FeedId,
  type PriceSource,
  type PriceSourceKind,
  type PriceTick,
  type UnixSeconds,
} from "../domain.js";
import { RpcHttpError } from "../stellar.js";
import { applyHalfSpread, decimalToPrice18 } from "./decimal.js";

export const HORIZON_XLM_USDC_ORDERBOOK_URL =
  "https://horizon.stellar.org/order_book?selling_asset_type=native&buying_asset_type=credit_alphanum4&buying_asset_code=USDC&buying_asset_issuer=GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN&limit=1";

export const COINBASE_XLM_USD_SPOT_URL = "https://api.coinbase.com/v2/prices/XLM-USD/spot";

export interface HorizonOrderBookLevel {
  readonly price: string;
  readonly amount?: string;
}

export interface HorizonOrderBookResponse {
  readonly bids?: readonly HorizonOrderBookLevel[];
  readonly asks?: readonly HorizonOrderBookLevel[];
}

export interface CoinbaseSpotResponse {
  readonly data?: {
    readonly amount?: string;
    readonly base?: string;
    readonly currency?: string;
  };
}

export function parseHorizonOrderBook(
  payload: HorizonOrderBookResponse,
  feedId: FeedId,
  observedAt: UnixSeconds,
  source: PriceSourceKind = "live",
): PriceTick {
  const topBid = payload.bids?.[0]?.price;
  const topAsk = payload.asks?.[0]?.price;
  if (!topBid || !topAsk) {
    throw new Error("Horizon order book missing best bid or ask");
  }
  const rawBid = decimalToPrice18(topBid);
  const rawAsk = decimalToPrice18(topAsk);
  const bid = rawBid <= rawAsk ? rawBid : rawAsk;
  const ask = rawBid <= rawAsk ? rawAsk : rawBid;
  const price = parsePrice18((bid + ask) / 2n);
  return {
    feedId,
    price,
    bid,
    ask,
    observedAt: parseUnixSeconds(observedAt),
    source,
  };
}

export function parseCoinbaseSpot(
  payload: CoinbaseSpotResponse,
  feedId: FeedId,
  observedAt: UnixSeconds,
  source: PriceSourceKind = "live",
): PriceTick {
  const amount = payload.data?.amount;
  if (!amount) {
    throw new Error("Coinbase spot response missing data.amount");
  }
  const mid = decimalToPrice18(amount);
  const { price, bid, ask } = applyHalfSpread(mid, 5n);
  return {
    feedId,
    price,
    bid,
    ask,
    observedAt: parseUnixSeconds(observedAt),
    source,
  };
}

export type FetchLike = (input: string, init?: { signal?: AbortSignal }) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}>;

export interface FetchLivePriceOptions {
  readonly fetchFn?: FetchLike;
  readonly now?: () => UnixSeconds;
  readonly source?: PriceSourceKind;
  readonly timeoutMs?: number;
  readonly horizonUrl?: string;
  readonly coinbaseUrl?: string;
}

async function fetchJsonWithTimeout(
  url: string,
  fetchFn: FetchLike,
  timeoutMs: number,
): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchFn(url, { signal: controller.signal });
    if (!res.ok) {
      throw new RpcHttpError(res.status, `HTTP ${res.status} from ${url}`);
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchLiveXlmPrice(
  feedId: FeedId,
  opts: FetchLivePriceOptions = {},
): Promise<PriceTick> {
  const fetchFn: FetchLike = opts.fetchFn ?? fetch;
  const now = opts.now ?? (() => parseUnixSeconds(Math.floor(Date.now() / 1000)));
  const source = opts.source ?? "live";
  const timeoutMs = opts.timeoutMs ?? 8_000;
  const horizonUrl = opts.horizonUrl ?? HORIZON_XLM_USDC_ORDERBOOK_URL;
  const coinbaseUrl = opts.coinbaseUrl ?? COINBASE_XLM_USD_SPOT_URL;

  if (source === "mainnet") {
    const payload = await fetchJsonWithTimeout(coinbaseUrl, fetchFn, timeoutMs) as CoinbaseSpotResponse;
    return { ...parseCoinbaseSpot(payload, feedId, now(), source), markProxy: "coinbase" };
  }

  try {
    const json = (await fetchJsonWithTimeout(horizonUrl, fetchFn, timeoutMs)) as HorizonOrderBookResponse;
    return parseHorizonOrderBook(json, feedId, now(), source);
  } catch (horizonErr) {
    try {
      const json = (await fetchJsonWithTimeout(coinbaseUrl, fetchFn, timeoutMs)) as CoinbaseSpotResponse;
      return parseCoinbaseSpot(json, feedId, now(), source);
    } catch (coinbaseErr) {
      throw new Error(
        `All live XLM/USD price sources failed: horizon=(${String(horizonErr)}), coinbase=(${String(coinbaseErr)})`,
      );
    }
  }
}

export interface LivePriceSourceOptions extends FetchLivePriceOptions {
  readonly intervalMs?: number;
  readonly kind?: "live" | "mainnet";
  readonly onError?: (err: unknown) => void;
}

export class LivePriceSource implements PriceSource {
  readonly kind: PriceSourceKind;
  private readonly intervalMs: number;
  private readonly fetchOpts: FetchLivePriceOptions;
  private readonly onError?: (err: unknown) => void;
  private readonly latestByFeed = new Map<FeedId, PriceTick>();
  private readonly listeners = new Map<FeedId, Set<(tick: PriceTick) => void>>();
  private readonly timers = new Map<FeedId, ReturnType<typeof setInterval>>();
  private readonly inflight = new Set<FeedId>();

  constructor(options: LivePriceSourceOptions = {}) {
    this.kind = options.kind ?? "live";
    this.intervalMs = options.intervalMs ?? 5_000;
    this.onError = options.onError;
    this.fetchOpts = { ...options, source: this.kind };
  }

  latest(feedId: FeedId): PriceTick | undefined {
    return this.latestByFeed.get(feedId);
  }

  async pollOnce(feedId: FeedId): Promise<PriceTick> {
    const tick = await fetchLiveXlmPrice(feedId, this.fetchOpts);
    this.latestByFeed.set(feedId, tick);
    const subs = this.listeners.get(feedId);
    if (subs) {
      for (const fn of subs) {
        fn(tick);
      }
    }
    return tick;
  }

  subscribe(feedId: FeedId, onTick: (tick: PriceTick) => void): () => void {
    let subs = this.listeners.get(feedId);
    if (!subs) {
      subs = new Set();
      this.listeners.set(feedId, subs);
    }
    subs.add(onTick);

    if (!this.timers.has(feedId)) {
      const runPoll = () => {
        if (this.inflight.has(feedId)) return;
        this.inflight.add(feedId);
        void this.pollOnce(feedId)
          .catch((err) => {
            this.onError?.(err);
            // Re-emit the last good tick, unchanged, so the risk engine sees its age and can pause.
            const last = this.latestByFeed.get(feedId);
            if (last) {
              for (const fn of this.listeners.get(feedId) ?? []) fn(last);
            }
          })
          .finally(() => {
            this.inflight.delete(feedId);
          });
      };
      runPoll();
      const timer = setInterval(runPoll, this.intervalMs);
      this.timers.set(feedId, timer);
    }

    return () => {
      const set = this.listeners.get(feedId);
      if (!set) return;
      set.delete(onTick);
      if (set.size === 0) {
        this.listeners.delete(feedId);
        const timer = this.timers.get(feedId);
        if (timer) {
          clearInterval(timer);
          this.timers.delete(feedId);
        }
      }
    };
  }
}
