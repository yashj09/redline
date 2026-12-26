import type { Clock } from "./clock.js";
import type { UnixSeconds } from "./domain.js";

const MIN_READ_GAP_MS = 5_000;

/**
 * The latest value read from a real network by an Agent whose Clock may run fast.
 * A fast Clock must not poll the network faster, so between reads the last good value
 * counts as current. Once a read fails or hangs, the value ages and can go stale.
 */
export class PacedReading<T extends { readonly observedAt: UnixSeconds }> {
  private value: T | null = null;
  private readStartedAtMs = Number.NEGATIVE_INFINITY;
  private status: "good" | "reading" | "failed" = "failed";

  constructor(private readonly clock: Clock) {}

  /** At real speed the caller's own interval already paces the reads. */
  get due(): boolean {
    if (this.status === "reading") return false;
    return this.clock.speed === 1 || this.clock.real.nowMs() - this.readStartedAtMs >= MIN_READ_GAP_MS;
  }

  async refresh(read: () => Promise<T>): Promise<T> {
    this.readStartedAtMs = this.clock.real.nowMs();
    this.status = "reading";
    try {
      this.value = await read();
      this.status = "good";
      return this.value;
    } catch (err) {
      this.status = "failed";
      throw err;
    }
  }

  current(): T | null {
    return this.value && this.status === "good"
      ? { ...this.value, observedAt: this.clock.now() }
      : this.value;
  }
}
