import { describe, expect, it } from "vitest";
import { NEW_DRAFT } from "../app/rules";
import type { Candle } from "./candles";
import { runPast } from "./past-run";

const T = 1_798_320_000;
const candles = (...closes: number[]): readonly Candle[] =>
  closes.map((close, i) => ({ at: T + i * 60, open: close, high: close, low: close, close, scripted: false }));
const climb = Array.from({ length: 30 }, (_, i) => 0.1 * 1.004 ** i);
const fall = Array.from({ length: 30 }, (_, i) => climb.at(-1)! * 0.996 ** i);

const ran = async (closes: readonly number[], over: Partial<typeof NEW_DRAFT> = {}) => {
  const answer = await runPast(candles(...closes), { ...NEW_DRAFT, ...over });
  if (answer.kind !== "ran") throw new Error(answer.why);
  return answer.run;
};

describe("a strategy on past prices", () => {
  it("buys a climb and sells once it turns, and counts the fees", async () => {
    const { marks, trades, result, braked } = await ran([...climb, ...fall]);
    expect(marks.map(({ side }) => side)).toEqual(["buy", "sell"]);
    expect(trades).toBe(1);
    expect(braked).toBe(false);
    const [bought, sold] = marks.map(({ at }) => [...climb, ...fall][Math.round((at - T) / 60)]!);
    const priceAlone = 10 * (sold! / bought! - 1);
    expect(result).toBeGreaterThan(0);
    expect(result).toBeLessThan(priceAlone);
  });

  it("does nothing while the price does nothing", async () => {
    expect(await ran(Array.from({ length: 60 }, () => 0.1))).toMatchObject({ trades: 0, result: 0, marks: [] });
  });

  it("trades inside the limit it is given", async () => {
    expect((await ran([...climb, ...fall], { limit: 4 })).marks[0]!.amount).toBe(4);
  });

  it("stops itself at the brake, as the agent would", async () => {
    const crash = [...climb, climb.at(-1)! * 0.9, climb.at(-1)! * 0.89, climb.at(-1)! * 0.89];
    expect(await ran(crash, { brake: 0.1 })).toMatchObject({ braked: true });
  });

  it.each(["basis", "carry", "hedge"])("says why %s cannot be tried, instead of guessing", async (strategy) => {
    expect(await runPast(candles(...climb), { ...NEW_DRAFT, strategy })).toMatchObject({ kind: "cannot", why: expect.stringMatching(/past/) });
  });
});
