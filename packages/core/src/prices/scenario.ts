import {
  parsePrice18,
  parseUnixSeconds,
  type FeedId,
  type PriceSource,
  type PriceTick,
  type UnixSeconds,
} from "../domain.js";
import { scalePrice18 } from "./decimal.js";
import { fetchLiveXlmPrice, type FetchLivePriceOptions } from "./live.js";

export interface ScenarioDefinition {
  readonly name: string;
  readonly description: string;
  multiplierAt(elapsedSec: number): number;
}

function lerp(start: number, end: number, t: number): number {
  const clamped = Math.max(0, Math.min(1, t));
  return start + (end - start) * clamped;
}

/** Price multiples at these seconds, with straight lines between them. */
type Path = readonly (readonly [second: number, multiple: number])[];

function along(path: Path, second: number): number {
  const next = path.findIndex(([at]) => at > second);
  if (next <= 0) return path.at(next === 0 ? 0 : -1)![1];
  const [from, low] = path[next - 1]!;
  const [to, high] = path[next]!;
  return lerp(low, high, (second - from) / (to - from));
}

/**
 * Twelve minutes with two climbs, two quiet spells and two falls, ending where it began. Trend, breakout and basis all
 * trade on it, win and lose, and come out about level.
 */
const PRACTICE_MARKET: Path = [
  [0, 1], [10, 1.01], [420, 1.018], [435, 1.009], [445, 1.008], [470, 1.019], [680, 1.022], [705, 1.002], [720, 1],
];

export const SCENARIOS: Readonly<Record<string, ScenarioDefinition>> = {
  crash: {
    name: "crash",
    description: "-15% linear drop over 60 seconds, then flat at 0.85x",
    multiplierAt(elapsedSec: number): number {
      if (elapsedSec <= 0) return 1.0;
      if (elapsedSec >= 60) return 0.85;
      return lerp(1.0, 0.85, elapsedSec / 60);
    },
  },
  "flash-crash": {
    name: "flash-crash",
    description: "-6% at once, then on down to 0.85x over 60 seconds",
    multiplierAt(elapsedSec: number): number {
      if (elapsedSec <= 0) return 1.0;
      if (elapsedSec <= 35) return lerp(0.94, 0.91, elapsedSec / 35);
      return lerp(0.91, 0.85, (elapsedSec - 35) / 25);
    },
  },
  practice: {
    name: "practice",
    description: "A 12-minute market with climbs, quiet spells and falls of up to 2%, on repeat",
    multiplierAt: (elapsedSec) => along(PRACTICE_MARKET, Math.max(0, elapsedSec) % PRACTICE_MARKET.at(-1)![0]),
  },
  lift: {
    name: "lift",
    description: "+1% climb over 10 seconds, then flat at 1.01x",
    multiplierAt: (elapsedSec) => lerp(1.0, 1.01, elapsedSec / 10),
  },
  rally: {
    name: "rally",
    description: "+3% linear climb over 40 seconds, then flat at 1.03x",
    multiplierAt(elapsedSec: number): number {
      if (elapsedSec <= 0) return 1.0;
      if (elapsedSec >= 40) return 1.03;
      return lerp(1.0, 1.03, elapsedSec / 40);
    },
  },
  "round-trip": {
    name: "round-trip",
    description: "Flat warmup, +4% ramp up to trigger open, hold past 30s lock, then -8% ramp down to close",
    multiplierAt(elapsedSec: number): number {
      if (elapsedSec <= 10) return 1.0;
      if (elapsedSec <= 35) return lerp(1.0, 1.04, (elapsedSec - 10) / 25);
      if (elapsedSec <= 50) return lerp(1.04, 1.038, (elapsedSec - 35) / 15);
      if (elapsedSec <= 105) return lerp(1.038, 0.95, (elapsedSec - 50) / 55);
      return 0.95;
    },
  },
};

export function getScenario(name: string): ScenarioDefinition {
  const found = SCENARIOS[name];
  if (!found) {
    throw new Error(`Unknown scenario "${name}". Available: ${Object.keys(SCENARIOS).join(", ")}`);
  }
  return found;
}

export function scaleTickWithScenario(
  feedId: FeedId,
  anchor: PriceTick,
  definition: ScenarioDefinition,
  elapsedSec: number,
  observedAt: UnixSeconds,
): PriceTick {
  const mult = definition.multiplierAt(elapsedSec);
  const price = scalePrice18(anchor.price, mult);
  const rawBid = scalePrice18(anchor.bid, mult);
  const rawAsk = scalePrice18(anchor.ask, mult);
  const bid = rawBid <= price ? rawBid : price;
  const ask = rawAsk >= price ? rawAsk : parsePrice18(price);
  return {
    feedId,
    price,
    bid,
    ask,
    observedAt: parseUnixSeconds(observedAt),
    source: "scenario",
    scenario: definition.name,
  };
}

export interface ScenarioPriceSourceOptions {
  readonly scenario: string;
  readonly intervalMs?: number;
  readonly anchorFetcher?: (feedId: FeedId) => Promise<PriceTick>;
  readonly fetchOpts?: FetchLivePriceOptions;
  readonly now?: () => UnixSeconds;
  readonly onError?: (err: unknown) => void;
}

export class ScenarioPriceSource implements PriceSource {
  readonly kind = "scenario" as const;
  readonly definition: ScenarioDefinition;
  private readonly intervalMs: number;
  private readonly anchorFetcher: (feedId: FeedId) => Promise<PriceTick>;
  private readonly now: () => UnixSeconds;
  private readonly onError?: (err: unknown) => void;
  private readonly anchors = new Map<FeedId, { tick: PriceTick; startedAt: UnixSeconds }>();
  private readonly latestByFeed = new Map<FeedId, PriceTick>();
  private readonly listeners = new Map<FeedId, Set<(tick: PriceTick) => void>>();
  private readonly timers = new Map<FeedId, ReturnType<typeof setInterval>>();

  constructor(options: ScenarioPriceSourceOptions) {
    this.definition = getScenario(options.scenario);
    this.intervalMs = options.intervalMs ?? 5_000;
    this.now = options.now ?? (() => parseUnixSeconds(Math.floor(Date.now() / 1000)));
    this.anchorFetcher =
      options.anchorFetcher ?? ((feedId) => fetchLiveXlmPrice(feedId, options.fetchOpts));
    this.onError = options.onError;
  }

  latest(feedId: FeedId): PriceTick | undefined {
    return this.latestByFeed.get(feedId);
  }

  async ensureAnchor(feedId: FeedId): Promise<{ tick: PriceTick; startedAt: UnixSeconds }> {
    let existing = this.anchors.get(feedId);
    if (!existing) {
      const tick = await this.anchorFetcher(feedId);
      existing = { tick, startedAt: this.now() };
      this.anchors.set(feedId, existing);
    }
    return existing;
  }

  tickAt(feedId: FeedId, anchor: PriceTick, elapsedSec: number, observedAt: UnixSeconds): PriceTick {
    return scaleTickWithScenario(feedId, anchor, this.definition, elapsedSec, observedAt);
  }

  async pollOnce(feedId: FeedId): Promise<PriceTick> {
    const { tick: anchor, startedAt } = await this.ensureAnchor(feedId);
    const current = this.now();
    const elapsedSec = Math.max(0, current - startedAt);
    const tick = this.tickAt(feedId, anchor, elapsedSec, current);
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
      let running = false;
      const runStep = () => {
        if (running) return;
        running = true;
        void this.pollOnce(feedId)
          .catch((err) => {
            this.onError?.(err);
          })
          .finally(() => {
            running = false;
          });
      };
      runStep();
      const timer = setInterval(runStep, this.intervalMs);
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
