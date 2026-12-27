import type { Candle } from "./candles";
import { fetchEarlierTrades, fetchPastTrades, fetchSpot, fetchTestnetLedger } from "./horizon";

const POLL_MS = 10_000;
/** Horizon turns a burst of visitors away for a moment, so the first retry comes soon. */
const RETRIES_MS = [2_000, 6_000, 15_000, 30_000];
/** After this long, the last hours are no longer the last hours. */
const STALE_MS = 10 * 60_000;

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
  private pastAt = 0;
  private hours: { readonly at: number; readonly candles: Promise<readonly Candle[]> } | null = null;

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

  /** Real trades of most of a day up to now. Read only when something asks for them, and again once they are old. */
  readHours = (): Promise<readonly Candle[]> => {
    const now = Date.now();
    if (!this.hours || now - this.hours.at > STALE_MS) {
      const last = this.hours?.candles;
      const candles = this.fetchHours().catch((error: unknown) => {
        // The next one to ask tries again. Until that works, older hours are better than none.
        this.hours = null;
        if (last) return last;
        throw error;
      });
      this.hours = { at: now, candles };
    }
    return this.hours.candles;
  };

  private async fetchHours(): Promise<readonly Candle[]> {
    const { past } = this.view;
    const newest = past.length > 0 && Date.now() - this.pastAt < STALE_MS ? past : await fetchPastTrades();
    const earlier = await fetchEarlierTrades(newest[0]!.at).catch(() => []);
    return [...earlier, ...newest];
  }

  private async readPast(attempt: number): Promise<void> {
    try {
      const past = await fetchPastTrades();
      this.pastAt = Date.now();
      this.set({ past, pastStatus: "ready" });
    } catch {
      this.set({ pastStatus: "failed" });
      const wait = RETRIES_MS[attempt - 1];
      if (wait !== undefined) setTimeout(() => void this.readPast(attempt + 1), wait);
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
