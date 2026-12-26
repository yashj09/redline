import { describe, expect, it } from "vitest";
import { parsePrice18, type DecisionView } from "../lib/wire";
import { actOf } from "./acts";

const decision = (over: Partial<DecisionView>): DecisionView =>
  ({
    id: "d-1",
    at: 100,
    price: parsePrice18("116300000000000000"),
    intentKind: "open",
    intentSummary: "open long 10.00 USDC",
    rationale: "open long on uptrend 20bps >= 12bps",
    verdictKind: "allowed",
    outcomeKind: "simulated",
    ...over,
  }) as DecisionView;

const say = (over: Partial<DecisionView>) => {
  const act = actOf(decision(over));
  return act && `${act.did} ${act.why}`;
};

describe("what the Agent did, in plain words", () => {
  it.each<[Partial<DecisionView>, string | null]>([
    [{}, "Bought $10 of XLM at $0.1163. The price was rising."],
    [{ intentSummary: "open short 12.50 USDC", rationale: "downtrend" }, "Sold $12.50 of XLM at $0.1163. The price was falling."],
    [{ intentKind: "reduce", intentSummary: "reduce long all", rationale: "close long on mode=ReduceOnly" }, "Sold everything at $0.1163. It had hit its own brake."],
    [{ intentKind: "set-mode", intentSummary: "set_mode(ReduceOnly)", rationale: "daily loss 0.6 > cap 0.5" }, "Switched itself to closing only. The loss went past its own brake."],
    [{ intentKind: "set-mode", intentSummary: "set_mode(Stopped)" }, "Locked itself. Only you can restart it."],
    [{ verdictKind: "blocked" }, "Tried a $10 trade and was refused. It was outside your rules."],
    [{ intentKind: "hold", intentSummary: "hold" }, null],
  ])("%o", (over, words) => {
    expect(say(over)).toBe(words);
  });

  it("marks trades for the chart, and nothing else", () => {
    expect(actOf(decision({}))?.trade).toBe("bought");
    expect(actOf(decision({ intentKind: "set-mode", intentSummary: "set_mode(Stopped)" }))?.trade).toBeNull();
    expect(actOf(decision({ verdictKind: "blocked" }))?.trade).toBeNull();
  });
});
