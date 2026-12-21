import {
  parseUnixSeconds,
  type FeedId,
  type PriceSource,
  type PriceSourceKind,
  type PriceTick,
  type UnixSeconds,
} from "../domain.js";
import { fetchLiveXlmPrice, type FetchLivePriceOptions } from "./live.js";
import {
  getScenario,
  scaleTickWithScenario,
  type ScenarioDefinition,
} from "./scenario.js";

export interface SwitchablePriceSourceOptions {
  readonly intervalMs?: number;
  readonly liveFetcher?: (feedId: FeedId) => Promise<PriceTick>;
  readonly fetchOpts?: FetchLivePriceOptions;
  readonly now?: () => UnixSeconds;
  readonly onError?: (err: unknown) => void;
  readonly initialScenario?: string | null;
}

interface ScenarioAnchor {
  readonly tick: PriceTick;
  readonly startedAt: UnixSeconds;
}

export class SwitchablePriceSource implements PriceSource {
  private readonly intervalMs: number;
  private readonly liveFetcher: (feedId: FeedId) => Promise<PriceTick>;
  private readonly now: () => UnixSeconds;
  private readonly onError?: (err: unknown) => void;

  private scenarioDef: ScenarioDefinition | null = null;
  private readonly anchors = new Map<FeedId, ScenarioAnchor>();
  private readonly lastLiveByFeed = new Map<FeedId, PriceTick>();
  private readonly latestByFeed = new Map<FeedId, PriceTick>();
  private readonly listeners = new Map<FeedId, Set<(tick: PriceTick) => void>>();
  private readonly timers = new Map<FeedId, ReturnType<typeof setInterval>>();
  private readonly inflight = new Set<FeedId>();

  constructor(options: SwitchablePriceSourceOptions = {}) {
    this.intervalMs = options.intervalMs ?? 5_000;
    this.now = options.now ?? (() => parseUnixSeconds(Math.floor(Date.now() / 1000)));
    this.liveFetcher =
      options.liveFetcher ??
      ((feedId) => fetchLiveXlmPrice(feedId, { now: this.now, ...options.fetchOpts }));
    this.onError = options.onError;
    if (options.initialScenario) {
      this.scenarioDef = getScenario(options.initialScenario);
    }
  }

  get kind(): PriceSourceKind {
    return this.scenarioDef ? "scenario" : "live";
  }

  activeScenario(): string | null {
    return this.scenarioDef?.name ?? null;
  }

  latest(feedId: FeedId): PriceTick | undefined {
    return this.latestByFeed.get(feedId);
  }

  latestLive(feedId: FeedId): PriceTick | undefined {
    return this.lastLiveByFeed.get(feedId);
  }

  setScenario(name: string | null): void {
    if (name === null) {
      this.scenarioDef = null;
      this.anchors.clear();
    } else {
      this.scenarioDef = getScenario(name);
      this.anchors.clear();
      const startedAt = this.now();
      for (const [feedId, liveTick] of this.lastLiveByFeed.entries()) {
        this.anchors.set(feedId, { tick: liveTick, startedAt });
      }
    }

    for (const feedId of this.listeners.keys()) {
      this.triggerPoll(feedId);
    }
  }

  private emit(feedId: FeedId, tick: PriceTick): void {
    this.latestByFeed.set(feedId, tick);
    const subs = this.listeners.get(feedId);
    if (!subs) return;
    for (const fn of subs) {
      fn(tick);
    }
  }

  private async ensureAnchor(feedId: FeedId): Promise<ScenarioAnchor> {
    let existing = this.anchors.get(feedId);
    if (!existing) {
      let liveTick = this.lastLiveByFeed.get(feedId);
      if (!liveTick) {
        liveTick = await this.liveFetcher(feedId);
        this.lastLiveByFeed.set(feedId, liveTick);
      }
      existing = { tick: liveTick, startedAt: this.now() };
      this.anchors.set(feedId, existing);
    }
    return existing;
  }

  async pollOnce(feedId: FeedId): Promise<PriceTick> {
    const active = this.scenarioDef;
    if (!active) {
      const tick = await this.liveFetcher(feedId);
      this.lastLiveByFeed.set(feedId, tick);
      this.emit(feedId, tick);
      return tick;
    }

    const { tick: anchor, startedAt } = await this.ensureAnchor(feedId);
    const current = this.now();
    const elapsedSec = Math.max(0, current - startedAt);
    const tick = scaleTickWithScenario(feedId, anchor, active, elapsedSec, current);
    this.emit(feedId, tick);
    return tick;
  }

  private triggerPoll(feedId: FeedId): void {
    if (this.inflight.has(feedId)) return;
    this.inflight.add(feedId);
    void this.pollOnce(feedId)
      .catch((err) => {
        this.onError?.(err);
        if (!this.scenarioDef) {
          // Re-emit the last live tick unchanged so staleness rules still trip if upstream dies.
          const last = this.lastLiveByFeed.get(feedId);
          if (last) {
            this.emit(feedId, last);
          }
        }
      })
      .finally(() => {
        this.inflight.delete(feedId);
      });
  }

  subscribe(feedId: FeedId, onTick: (tick: PriceTick) => void): () => void {
    let subs = this.listeners.get(feedId);
    if (!subs) {
      subs = new Set();
      this.listeners.set(feedId, subs);
    }
    subs.add(onTick);

    if (!this.timers.has(feedId)) {
      this.triggerPoll(feedId);
      const timer = setInterval(() => this.triggerPoll(feedId), this.intervalMs);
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
