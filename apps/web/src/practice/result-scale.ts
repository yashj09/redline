import type { History } from "./history";

/** Agent seconds across the chart. At 10x that is 24 seconds of watching. */
export const WINDOW_SECONDS = 240;
const HEADROOM = 0.25;
const DEPTH = 0.8;

export interface ResultScale {
  readonly x: (at: number) => number;
  readonly y: (result: number) => number;
  /** How far the whole drawing has moved left. */
  readonly scrolled: number;
  readonly headX: number;
}

export function resultScale(
  history: Pick<History, "openedAt" | "now" | "samples" | "brakeAt">,
  width: number,
  height: number,
): ResultScale {
  const perSecond = width / WINDOW_SECONDS;
  const results = history.samples.map(({ result }) => result);
  const top = Math.max(HEADROOM, ...results.map((result) => result * 1.2));
  const bottom = Math.min(-DEPTH, history.brakeAt * 1.5, ...results.map((result) => result * 1.4));
  const x = (at: number) => (at - history.openedAt) * perSecond;
  const scrolled = Math.max(0, x(history.now) - width);
  return {
    x,
    y: (result) => ((top - result) / (top - bottom)) * height,
    scrolled,
    headX: x(history.now) - scrolled,
  };
}
