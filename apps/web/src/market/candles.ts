/** One minute of prices. Times are in seconds. */
export interface Candle {
  /** The start of the minute. */
  readonly at: number;
  readonly open: number;
  readonly high: number;
  readonly low: number;
  readonly close: number;
  /** A script moved this price. */
  readonly scripted: boolean;
  /** The agent saw it while this page was open. */
  readonly session?: true;
  /** Real trades from before the agent's own prices. The agent never traded on it. */
  readonly borrowed?: true;
}

export interface Tick extends Pick<Candle, "at" | "scripted" | "session"> {
  readonly price: number;
}

const MINUTE = 60;
const MOST_CANDLES = 900;
const LONGEST_GAP = 10 * MINUTE;
/** The last trade and the middle of the order book differ by a few basis points. More than this is a real move. */
const SAME_PRICE = 0.005;

export const minuteOf = (at: number): number => Math.floor(at / MINUTE) * MINUTE;

const opened = ({ at, price, scripted, session }: Tick): Candle =>
  ({ at: minuteOf(at), open: price, high: price, low: price, close: price, scripted, ...(session && { session }) });

/** Adds the agent's next price. A script that starts mid-minute starts a candle of its own. */
export function addTick(candles: readonly Candle[], tick: Tick): readonly Candle[] {
  const last = candles.at(-1);
  if (!last || minuteOf(tick.at) > last.at || last.scripted !== tick.scripted) {
    return [...candles, opened(tick)].slice(-MOST_CANDLES);
  }
  if (tick.at < last.at || tick.price === last.close) return candles;
  const { price } = tick;
  const grown = { ...last, high: Math.max(last.high, price), low: Math.min(last.low, price), close: price };
  return [...candles.slice(0, -1), grown];
}

/** Puts prices the agent saw earlier in front of the ones the page has. */
export function addEarlier(candles: readonly Candle[], ticks: readonly Tick[]): readonly Candle[] {
  const first = candles[0];
  const earlier = ticks
    .filter(({ at }) => !first || minuteOf(at) < first.at)
    .reduce<readonly Candle[]>(addTick, []);
  return earlier.length === 0 ? candles : [...earlier, ...candles];
}

/**
 * An agent that was off for a while left a hole, which real trades fill better than what it saw days ago. A hole in what
 * it saw since this page opened is only a computer that slept, and what came before it still belongs to the story.
 */
function sinceLastGap(candles: readonly Candle[]): readonly Candle[] {
  const start = candles.findLastIndex(({ at }, i) => i > 0 && !candles[i - 1]!.session && at - candles[i - 1]!.at > LONGEST_GAP);
  return start < 0 ? candles : candles.slice(start);
}

/**
 * Real trades, then the agent's own prices. The two are read from different places, so the past is moved by the few
 * basis points between them. A bigger difference is real, and stays.
 */
export function join(history: readonly Candle[], seen: readonly Candle[]): readonly Candle[] {
  const own = sinceLastGap(seen);
  const first = own[0];
  if (!first) return history;
  const before = history.filter(({ at }) => at < first.at).map((candle): Candle => ({ ...candle, borrowed: true }));
  const last = before.at(-1);
  if (!last) return own;
  const shift = first.open / last.close;
  if (Math.abs(shift - 1) > SAME_PRICE) return [...before, ...own];
  const moved = before.map((candle) => ({
    ...candle,
    open: candle.open * shift,
    high: candle.high * shift,
    low: candle.low * shift,
    close: candle.close * shift,
  }));
  return [...moved, ...own];
}

/** Where each stretch of scripted prices begins and ends, as positions in the list. */
export function scriptedSpans(candles: readonly Candle[]): readonly { readonly from: number; readonly to: number }[] {
  const spans: { from: number; to: number }[] = [];
  candles.forEach(({ scripted }, i) => {
    if (!scripted) return;
    const last = spans.at(-1);
    if (last?.to === i - 1) last.to = i;
    else spans.push({ from: i, to: i });
  });
  return spans;
}

/** The candle a moment belongs to, or the last one before it. */
export function indexAt(candles: readonly Candle[], at: number): number {
  return candles.findLastIndex((candle) => candle.at <= at);
}

/** The same prices in wider candles, for a chart with less room than minutes. */
export function widen(candles: readonly Candle[], minutes: number): readonly Candle[] {
  const span = minutes * MINUTE;
  return candles.reduce<Candle[]>((wide, candle) => {
    const at = Math.floor(candle.at / span) * span;
    const last = wide.at(-1);
    if (last?.at !== at || last.scripted !== candle.scripted) wide.push({ ...candle, at });
    else wide[wide.length - 1] = { ...last, high: Math.max(last.high, candle.high), low: Math.min(last.low, candle.low), close: candle.close };
    return wide;
  }, []);
}
