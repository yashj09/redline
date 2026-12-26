import { parseUnixSeconds, type UnixSeconds } from "./domain.js";

/** Real time and timers. Tests supply their own to run without waiting. */
export interface TimeSource {
  nowMs(): number;
  every(ms: number, fn: () => void): () => void;
}

export const SYSTEM_TIME: TimeSource = {
  nowMs: () => Date.now(),
  every(ms, fn) {
    const timer = setInterval(fn, ms);
    return () => clearInterval(timer);
  },
};

/** Time that starts at the real time and runs `speed` times as fast. */
export class Clock {
  private readonly startedAtMs: number;

  constructor(
    readonly speed = 1,
    readonly real: TimeSource = SYSTEM_TIME,
  ) {
    if (!Number.isFinite(speed) || speed < 1) {
      throw new RangeError(`Clock speed must be a number of at least 1, got ${speed}`);
    }
    this.startedAtMs = real.nowMs();
  }

  now(): UnixSeconds {
    const elapsedMs = (this.real.nowMs() - this.startedAtMs) * this.speed;
    return parseUnixSeconds(Math.floor((this.startedAtMs + elapsedMs) / 1000));
  }

  every(ms: number, fn: () => void): () => void {
    return this.real.every(ms / this.speed, fn);
  }
}
