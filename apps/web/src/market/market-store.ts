import type { Candle } from "./candles";
import { fetchEarlierTrades, fetchPastTrades, fetchSpot, fetchTestnetLedger } from "./horizon";

const POLL_MS = 10_000;
const RETRY_MS = 15_000;
const MOST_TRIES = 4;

/** What the page reads from the public networks by itself. Null until it has it, or once it stops answering. */
export interface MarketView {
  readonly past: readonly Candle[];
  readonly pastStatus: "loading" | "ready" | "failed";
  readonly spot: number | null;
  readonly ledger: number | null;
}

/** Real prices and ledgers. The Agent has its own, and never reads these. */
export class MarketStore {
  private view: MarketView = { past: [], pastStatus: "loading", spot: null, ledger: null };
  private readonly listeners = new Set<() => void>();
  private started = false;
  private earlier: Promise<readonly Candle[]> | null = null;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getView = (): MarketView => this.view;

  start(): void {
    if (this.started) return;
    this.started = true;
    void this.readPast(1);
    this.poll();
    setInterval(() => {
      if (document.visibilityState === "visible") this.poll();
    }, POLL_MS);
  }

  /** The hours before `past`, read once and only when something asks for them. */
  readEarlier = (): Promise<readonly Candle[]> => {
    const first = this.view.past[0];
    if (!first) return Promise.resolve([]);
    this.earlier ??= fetchEarlierTrades(first.at);
    return this.earlier;
  };

  private async readPast(attempt: number): Promise<void> {
    try {
      this.set({ past: await fetchPastTrades(), pastStatus: "ready" });
    } catch {
      this.set({ pastStatus: "failed" });
      if (attempt < MOST_TRIES) setTimeout(() => void this.readPast(attempt + 1), RETRY_MS);
    }
  }

  private poll(): void {
    fetchSpot().then((spot) => this.set({ spot }), () => this.set({ spot: null }));
    fetchTestnetLedger().then((ledger) => this.set({ ledger }), () => this.set({ ledger: null }));
  }

  private set(change: Partial<MarketView>): void {
    this.view = { ...this.view, ...change };
    for (const listener of this.listeners) listener();
  }
}
