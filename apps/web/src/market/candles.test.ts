import { describe, expect, it } from "vitest";
import { addEarlier, addTick, join, scriptedSpans, widen, type Candle, type Tick } from "./candles";
import { AXIS, scaleOf, viewOf } from "./chart-layout";
import { parseCandles } from "./horizon";

const T = 1_798_320_000;
const tick = (seconds: number, price: number, scripted = false): Tick => ({ at: T + seconds, price, scripted });
const built = (...ticks: Tick[]) => ticks.reduce<readonly Candle[]>(addTick, []);
const flat = (minutes: number, price: number): readonly Candle[] =>
  Array.from({ length: minutes }, (_, i) => ({ at: T - (minutes - i) * 60, open: price, high: price, low: price, close: price, scripted: false }));

describe("candles from the agent's prices", () => {
  it("puts every price of a minute into one candle", () => {
    expect(built(tick(0, 0.1), tick(5, 0.13), tick(10, 0.09), tick(55, 0.11))).toEqual([
      { at: T, open: 0.1, high: 0.13, low: 0.09, close: 0.11, scripted: false },
    ]);
    expect(built(tick(59, 0.1), tick(60, 0.2)).map(({ at }) => at)).toEqual([T, T + 60]);
  });

  it("starts a new candle where a script takes over, even in the middle of a minute", () => {
    const candles = built(tick(0, 0.1), tick(20, 0.1, true), tick(25, 0.12, true));
    expect(candles.map(({ scripted, close }) => [scripted, close])).toEqual([[false, 0.1], [true, 0.12]]);
    expect(scriptedSpans(candles)).toEqual([{ from: 1, to: 1 }]);
  });

  it("is the same list again when nothing changed, and ignores a price from before", () => {
    const candles = built(tick(60, 0.1));
    expect(addTick(candles, tick(65, 0.1))).toBe(candles);
    expect(addTick(candles, tick(0, 0.5))).toBe(candles);
  });

  it("puts what the agent saw before this page in front, and nothing twice", () => {
    const candles = built(tick(120, 0.12));
    const joined = addEarlier(candles, [tick(0, 0.1), tick(60, 0.11), tick(125, 0.5)]);
    expect(joined.map(({ close }) => close)).toEqual([0.1, 0.11, 0.12]);
  });
});

describe("joining real trades to the agent's prices", () => {
  it("moves the past by the few basis points between the two, so there is no false jump", () => {
    const joined = join(flat(3, 0.115), built(tick(0, 0.1152)));
    expect(joined).toHaveLength(4);
    expect(joined[2]!.close).toBeCloseTo(0.1152, 10);
  });

  it("leaves a real difference alone", () => {
    const joined = join(flat(3, 0.115), built(tick(0, 0.098, true)));
    expect(joined[2]!.close).toBe(0.115);
  });

  it("drops trades from the minute the agent already has, and works with either side missing", () => {
    const own = built(tick(-60, 0.115));
    expect(join(flat(3, 0.115), own)).toHaveLength(3);
    expect(join([], own)).toBe(own);
  });

  it("shows real trades, not what the agent saw before it was off for hours", () => {
    const own = built(tick(-5 * 86_400, 0.095, true), tick(0, 0.115), tick(60, 0.1151));
    const joined = join(flat(30, 0.115), own);
    expect(joined).toHaveLength(32);
    expect(joined.some(({ scripted }) => scripted)).toBe(false);
    expect(join(flat(2, 0.1), [])).toHaveLength(2);
  });
});

describe("a computer that slept, with the agent's clock at 10x", () => {
  const live = (seconds: number, price: number, scripted = false): Tick => ({ ...tick(seconds, price, scripted), session: true });
  const HOUR = 3_600;

  it("keeps everything the agent saw since the page opened, however long the hole", () => {
    const own = built(live(0, 0.115), live(60, 0.13, true), live(5 * HOUR, 0.14, true));
    const joined = join(flat(30, 0.115), own);
    expect(joined).toHaveLength(33);
    expect(joined.slice(-3).map(({ close }) => close)).toEqual([0.115, 0.13, 0.14]);
  });

  it("still drops what it saw days before the page opened", () => {
    const own = addEarlier(built(live(0, 0.115), live(2 * HOUR, 0.12)), [tick(-5 * 86_400, 0.095, true)]);
    expect(own).toHaveLength(3);
    expect(join(flat(30, 0.115), own)).toHaveLength(32);
  });

  it("draws no trade on a candle the agent did not see", () => {
    const at = (seconds: number) => ({ at: T + seconds, side: "buy", opens: true, amount: 10 }) as const;
    const candles = join(flat(30, 0.115), built(live(0, 0.13, true), live(60, 0.14, true), live(HOUR, 0.12)));
    const { marks, candles: drawn, entryIndex } = viewOf(
      { candles, marks: [at(-600), at(30), at(1_800), at(HOUR + 90)], entry: { at: T - 600, price: 0.13 } }, 900,
    );
    // One before the agent's prices, and one inside the hole, have no candle of their own.
    expect(marks.map((mark) => [mark.at - T, drawn[mark.index]!.at - T])).toEqual([[30, 0], [HOUR + 90, HOUR]]);
    expect(drawn[entryIndex!]!.at).toBe(T);
  });
});

it("reads Horizon's rows oldest first, and leaves out one that is not a price", () => {
  const row = (minute: number, close: string) => ({ timestamp: String((T + minute * 60) * 1_000), open: "0.1", high: "0.2", low: "0.1", close });
  expect(parseCandles({ _embedded: { records: [row(2, "0.12"), row(1, "NaN"), row(0, "0.11")] } }).map(({ at, close }) => [at - T, close]))
    .toEqual([[0, 0.11], [120, 0.12]]);
  expect(parseCandles(null)).toEqual([]);
});

describe("the chart", () => {
  const WIDTH = 500;
  const mark = (seconds: number, side: "buy" | "sell") => ({ at: T + seconds, side, opens: side === "buy", amount: 10 });

  it("keeps the newest candle at the right edge, however few there are", () => {
    for (const minutes of [1, 30, 400]) {
      const view = viewOf({ candles: flat(minutes, 0.1), marks: [], entry: null }, WIDTH);
      const { x, index } = scaleOf(view.range, view, WIDTH, 300);
      const place = x(view.candles.length - 1);
      expect(WIDTH - AXIS.right - place).toBeLessThan(18);
      expect(index(place)).toBe(view.candles.length - 1);
    }
  });

  it("puts a trade on the candle of its minute, and words only where they fit", () => {
    const candles = flat(40, 0.1);
    const marks = [mark(-600, "buy"), mark(-540, "buy"), mark(-540, "sell"), mark(-60 * 500, "buy")];
    const view = viewOf({ candles, marks, entry: null }, WIDTH);
    expect(view.marks.map(({ index, label }) => [view.candles[index]!.at - T, label])).toEqual([[-600, null], [-540, "BUY $10"], [-540, "SELL $10"]]);
  });

  it("keeps the price of the open trade in sight", () => {
    const view = viewOf({ candles: flat(10, 0.1), marks: [], entry: { at: T - 9_999, price: 0.12 } }, WIDTH);
    expect(view.range.high).toBeGreaterThan(0.12);
    expect(view.entryIndex).toBe(0);
  });

  it("shows all of a long stretch by widening the candles, with its highs and lows", () => {
    const candles = flat(1_000, 0.1).map((candle, i) => (i === 500 ? { ...candle, high: 0.3 } : candle));
    const view = viewOf({ candles, marks: [], entry: null, whole: true }, WIDTH);
    expect(view.candles.length * view.step).toBeLessThanOrEqual(WIDTH);
    expect(view.step).toBeGreaterThanOrEqual(4);
    expect(Math.max(...view.candles.map(({ high }) => high))).toBe(0.3);
    expect(widen(candles, 5)).toHaveLength(200);
  });
});
