import { Clock } from "../clock.js";
import type { FeedId, PriceSource, PriceSourceKind, PriceTick, UnixSeconds } from "../domain.js";
import { PacedReading } from "../paced-reading.js";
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
  readonly clock?: Clock;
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
  private readonly clock: Clock;
  private readonly onError?: (err: unknown) => void;

  private scenarioDef: ScenarioDefinition | null = null;
  private readonly anchors = new Map<FeedId, ScenarioAnchor>();
  private readonly liveByFeed = new Map<FeedId, PacedReading<PriceTick>>();
  private readonly latestByFeed = new Map<FeedId, PriceTick>();
  private readonly listeners = new Map<FeedId, Set<(tick: PriceTick) => void>>();
  private readonly stopTimers = new Map<FeedId, () => void>();

  constructor(options: SwitchablePriceSourceOptions = {}) {
    this.intervalMs = options.intervalMs ?? 5_000;
    const clock = options.clock ?? new Clock();
    this.clock = clock;
    this.liveFetcher =
      options.liveFetcher ??
      ((feedId) => fetchLiveXlmPrice(feedId, { now: () => clock.now(), ...options.fetchOpts }));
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
    return this.live(feedId).current() ?? undefined;
  }

  /** A scenario scales the last live price, or carries on from the last price of any kind. */
  setScenario(name: string | null, from: "live" | "latest" = "live"): void {
    this.scenarioDef = name === null ? null : getScenario(name);
    this.anchors.clear();
    if (this.scenarioDef) {
      for (const feedId of this.liveByFeed.keys()) {
        const tick = from === "live" ? this.latestLive(feedId) : this.latest(feedId);
        if (tick) this.anchors.set(feedId, { tick, startedAt: this.clock.now() });
      }
    }
    for (const feedId of this.listeners.keys()) this.step(feedId);
  }

  private live(feedId: FeedId): PacedReading<PriceTick> {
    let reading = this.liveByFeed.get(feedId);
    if (!reading) {
      reading = new PacedReading(this.clock);
      this.liveByFeed.set(feedId, reading);
    }
    return reading;
  }

  private emit(feedId: FeedId, tick: PriceTick): PriceTick {
    this.latestByFeed.set(feedId, tick);
    for (const fn of this.listeners.get(feedId) ?? []) fn(tick);
    return tick;
  }

  private emitScenario(feedId: FeedId, definition: ScenarioDefinition, anchor: ScenarioAnchor): PriceTick {
    const now = this.clock.now();
    const elapsedSec = Math.max(0, now - anchor.startedAt);
    return this.emit(feedId, scaleTickWithScenario(feedId, anchor.tick, definition, elapsedSec, now));
  }

  async pollOnce(feedId: FeedId): Promise<PriceTick> {
    let anchor = this.anchors.get(feedId);
    if (!this.scenarioDef || !anchor) {
      const tick = await this.live(feedId).refresh(() => this.liveFetcher(feedId));
      // A scenario may have started, or found its anchor, while the live price was on its way.
      if (!this.scenarioDef) return this.emit(feedId, tick);
      anchor = this.anchors.get(feedId) ?? { tick, startedAt: this.clock.now() };
      this.anchors.set(feedId, anchor);
    }
    return this.emitScenario(feedId, this.scenarioDef, anchor);
  }

  private step(feedId: FeedId): void {
    const live = this.live(feedId);
    if (this.anchors.has(feedId) || live.due) {
      void this.pollOnce(feedId).catch((err) => {
        this.onError?.(err);
        this.emitLastLive(feedId);
      });
    } else {
      this.emitLastLive(feedId);
    }
  }

  private emitLastLive(feedId: FeedId): void {
    const last = this.latestLive(feedId);
    if (last && !this.scenarioDef) this.emit(feedId, last);
  }

  subscribe(feedId: FeedId, onTick: (tick: PriceTick) => void): () => void {
    let subs = this.listeners.get(feedId);
    if (!subs) {
      subs = new Set();
      this.listeners.set(feedId, subs);
    }
    subs.add(onTick);

    if (!this.stopTimers.has(feedId)) {
      this.step(feedId);
      this.stopTimers.set(feedId, this.clock.every(this.intervalMs, () => this.step(feedId)));
    }

    return () => {
      const set = this.listeners.get(feedId);
      if (!set) return;
      set.delete(onTick);
      if (set.size === 0) {
        this.listeners.delete(feedId);
        this.stopTimers.get(feedId)?.();
        this.stopTimers.delete(feedId);
      }
    };
  }
}
