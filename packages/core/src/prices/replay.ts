import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  parseUnixSeconds,
  type FeedId,
  type PriceSource,
  type PriceTick,
} from "../domain.js";
import { applyHalfSpread, decimalToPrice18 } from "./decimal.js";

export interface Candle {
  readonly time: number;
  readonly low: number;
  readonly high: number;
  readonly open: number;
  readonly close: number;
  readonly volume: number;
}

export interface CandleFixture {
  readonly source: string;
  readonly url?: string;
  readonly symbol: string;
  readonly granularitySeconds: number;
  readonly startTime: string;
  readonly endTime: string;
  readonly fetchedAt?: string;
  readonly candles: readonly Candle[];
}

const here = dirname(fileURLToPath(import.meta.url));
// Works from both src/prices (tsx/vitest) and dist/prices (compiled).
export const DEFAULT_FIXTURE_PATH = resolve(here, "../../fixtures/xlm-usd-1m.json");

export function loadCandleFixture(fixturePath: string = DEFAULT_FIXTURE_PATH): CandleFixture {
  const raw = readFileSync(fixturePath, "utf8");
  const parsed = JSON.parse(raw) as CandleFixture;
  if (!Array.isArray(parsed.candles) || parsed.candles.length === 0) {
    throw new Error(`Fixture ${fixturePath} contains no candles`);
  }
  return parsed;
}

export function candlesToTicks(
  candles: readonly Candle[],
  feedId: FeedId,
  halfSpreadBps = 5n,
): PriceTick[] {
  return candles.map((c) => {
    const mid = decimalToPrice18(c.close);
    const { price, bid, ask } = applyHalfSpread(mid, halfSpreadBps);
    return {
      feedId,
      price,
      high: decimalToPrice18(c.high),
      low: decimalToPrice18(c.low),
      bid,
      ask,
      observedAt: parseUnixSeconds(c.time),
      source: "replay",
    };
  });
}

export interface ReplayPriceSourceOptions {
  readonly fixture?: CandleFixture;
  readonly fixturePath?: string;
  readonly halfSpreadBps?: bigint;
}

export class ReplayPriceSource implements PriceSource {
  readonly kind = "replay" as const;
  readonly fixture: CandleFixture;
  private readonly halfSpreadBps: bigint;
  private readonly latestByFeed = new Map<FeedId, PriceTick>();
  private readonly listeners = new Map<FeedId, Set<(tick: PriceTick) => void>>();

  constructor(options: ReplayPriceSourceOptions = {}) {
    this.fixture = options.fixture ?? loadCandleFixture(options.fixturePath);
    this.halfSpreadBps = options.halfSpreadBps ?? 5n;
  }

  ticksFor(feedId: FeedId): readonly PriceTick[] {
    return candlesToTicks(this.fixture.candles, feedId, this.halfSpreadBps);
  }

  latest(feedId: FeedId): PriceTick | undefined {
    return this.latestByFeed.get(feedId);
  }

  subscribe(feedId: FeedId, onTick: (tick: PriceTick) => void): () => void {
    let subs = this.listeners.get(feedId);
    if (!subs) {
      subs = new Set();
      this.listeners.set(feedId, subs);
    }
    subs.add(onTick);
    return () => {
      const set = this.listeners.get(feedId);
      if (!set) return;
      set.delete(onTick);
      if (set.size === 0) {
        this.listeners.delete(feedId);
      }
    };
  }

  emitAll(feedId: FeedId, maxTicks?: number): number {
    const all = this.ticksFor(feedId);
    const limit = maxTicks !== undefined ? Math.min(maxTicks, all.length) : all.length;
    const subs = this.listeners.get(feedId);
    for (let i = 0; i < limit; i++) {
      const tick = all[i]!;
      this.latestByFeed.set(feedId, tick);
      if (subs) {
        for (const fn of subs) {
          fn(tick);
        }
      }
    }
    return limit;
  }
}
