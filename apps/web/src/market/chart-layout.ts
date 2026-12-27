import { indexAt, scriptedSpans, widen, type Candle } from "./candles";

/** A trade on the chart. Times are in agent seconds. */
export interface Mark {
  readonly at: number;
  readonly side: "buy" | "sell";
  /** It opened a trade, rather than ending one. */
  readonly opens: boolean;
  /** Dollars. */
  readonly amount: number;
}

export interface ChartData {
  readonly candles: readonly Candle[];
  readonly marks: readonly Mark[];
  /** The open trade, from where it was bought. */
  readonly entry: { readonly at: number; readonly price: number } | null;
  /** Shows every candle, however narrow. Without it, only the newest that fit. */
  readonly whole?: boolean;
}

export interface Range {
  readonly low: number;
  readonly high: number;
}

export interface PlacedMark extends Mark {
  /** Position among the candles in view. */
  readonly index: number;
  readonly label: string | null;
}

export interface View {
  readonly candles: readonly Candle[];
  /** Pixels from one candle to the next. */
  readonly step: number;
  /** Empty places on the left while there are few candles, so the newest one always stands at the right. */
  readonly empty: number;
  readonly spans: readonly { readonly from: number; readonly to: number }[];
  readonly marks: readonly PlacedMark[];
  readonly entryIndex: number | null;
  readonly range: Range;
  readonly times: readonly { readonly index: number; readonly at: number }[];
}

/** Room for the prices on the right and the times below. */
export const AXIS = { right: 72, bottom: 26, top: 14, left: 10 };
const STEP = 9;
const THINNEST = 4;
const PAD = 0.09;
/** Pixels a trade's words need before the next one's fit beside them. */
const LABEL_ROOM = 66;
const TIME_ROOM = 108;
const TIME_STEPS = [1, 2, 5, 10, 15, 30, 60, 120, 240];

const plot = (width: number): number => width - AXIS.right - AXIS.left;
export const fits = (width: number): number => Math.max(12, Math.floor(plot(width) / STEP));

/** The newest candles that fit, and everything the chart draws on them. */
export function viewOf({ candles: all, marks, entry, whole = false }: ChartData, width: number): View {
  const { candles, minutes } = whole ? squeezed(all, width) : { candles: all.slice(-fits(width)), minutes: 1 };
  const step = whole && candles.length > 0 ? Math.min(STEP, plot(width) / candles.length) : STEP;
  const placed = marks
    .map((mark) => ({ ...mark, index: indexAt(candles, mark.at) }))
    .filter(({ at, index }) => isOwn(candles, index, at, minutes));
  const firstOwn = candles.findIndex(({ borrowed }) => !borrowed);
  return {
    candles,
    step,
    empty: whole ? 0 : fits(width) - candles.length,
    spans: scriptedSpans(candles),
    marks: labelled(placed, step),
    entryIndex: entry && candles.length > 0 ? Math.max(0, firstOwn, indexAt(candles, entry.at)) : null,
    range: rangeOf(candles, entry?.price ?? null),
    times: timesOf(candles, step),
  };
}

/** Whether a trade happened on this candle's prices, rather than in a hole after it. The newest candle is still going on. */
function isOwn(candles: readonly Candle[], index: number, at: number, minutes: number): boolean {
  const candle = candles[index];
  return candle !== undefined && !candle.borrowed && (index === candles.length - 1 || at < candle.at + minutes * 60);
}

/** Every candle, joined into wider ones until each has room to be seen. */
function squeezed(candles: readonly Candle[], width: number): { readonly candles: readonly Candle[]; readonly minutes: number } {
  const most = plot(width) / THINNEST;
  for (const minutes of [1, 2, 5, 10, 15, 30]) {
    const wide = minutes === 1 ? candles : widen(candles, minutes);
    if (wide.length <= most) return { candles: wide, minutes };
  }
  return { candles: widen(candles, 60), minutes: 60 };
}

export function rangeOf(candles: readonly Candle[], also: number | null): Range {
  if (candles.length === 0) return { low: 0, high: 1 };
  const low = Math.min(...candles.map((candle) => candle.low), also ?? Infinity);
  const high = Math.max(...candles.map((candle) => candle.high), also ?? -Infinity);
  const pad = Math.max((high - low) * PAD, high * 0.0004);
  return { low: low - pad, high: high + pad };
}

/** Words go on the newest trades first, and only where they do not run into each other. */
function labelled(marks: readonly Omit<PlacedMark, "label">[], step: number): readonly PlacedMark[] {
  const taken: Record<Mark["side"], number> = { buy: Infinity, sell: Infinity };
  return [...marks]
    .reverse()
    .map((mark) => {
      const free = (taken[mark.side] - mark.index) * step >= LABEL_ROOM;
      if (free) taken[mark.side] = mark.index;
      return { ...mark, label: free ? `${mark.side === "buy" ? "BUY" : "SELL"} $${Math.round(mark.amount)}` : null };
    })
    .reverse();
}

/** Round clock times, so a label moves with its candle instead of jumping to the next one. */
function timesOf(candles: readonly Candle[], width: number): View["times"] {
  const [first, last] = [candles[0], candles.at(-1)];
  if (!first || !last) return [];
  const apart = TIME_ROOM / width;
  const minutesPerCandle = Math.max(1, (last.at - first.at) / 60 / candles.length);
  const step = TIME_STEPS.find((minutes) => minutes / minutesPerCandle >= apart * 0.75) ?? 480;
  const slot = (at: number) => Math.floor(at / 60 / step);
  const times: { index: number; at: number }[] = [];
  candles.forEach(({ at }, index) => {
    const before = candles[index - 1];
    const starts = before ? slot(at) !== slot(before.at) : (at / 60) % step === 0;
    const previous = times.at(-1);
    if (starts && index >= 2 && (!previous || index - previous.index >= apart * 0.7)) times.push({ index, at });
  });
  return times;
}

/** Four to six round prices inside the range. */
export function pricesIn({ low, high }: Range): readonly number[] {
  const raw = (high - low) / 5;
  if (!(raw > 0)) return [];
  const unit = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((times) => times * unit).find((size) => size >= raw * 0.999) ?? raw;
  const prices: number[] = [];
  for (let n = Math.ceil(low / step); n * step < high; n += 1) prices.push(n * step);
  return prices;
}

/** Turns candles and prices into pixels. */
export function scaleOf({ low, high }: Range, { step, empty }: Pick<View, "step" | "empty">, width: number, height: number) {
  const floor = height - AXIS.bottom;
  const tall = floor - AXIS.top;
  return {
    right: width - AXIS.right,
    floor,
    x: (index: number) => AXIS.left + step * (index + empty + 0.5),
    y: (price: number) => AXIS.top + ((high - price) / (high - low)) * tall,
    price: (y: number) => high - ((y - AXIS.top) / tall) * (high - low),
    index: (x: number) => Math.floor((x - AXIS.left) / step) - empty,
  };
}
