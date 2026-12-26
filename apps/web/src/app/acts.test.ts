import { describe, expect, it } from "vitest";
import { parsePrice18, parseTokenAmount, type DecisionView, type FillView } from "../lib/wire";
import { actOf } from "./acts";

const fill = (over: Partial<FillView> = {}): FillView => ({
  side: "long", notional: parseTokenAmount(100_000_000n), price: parsePrice18("116400000000000000"), ...over,
});

const decision = (over: Partial<DecisionView>): DecisionView =>
  ({
    id: "d-1",
    at: 100,
    price: parsePrice18("116300000000000000"),
    intentKind: "open",
    intentSide: "long",
    asked: parseTokenAmount(100_000_000n),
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
    [{ fill: fill() }, "Bought $10 of XLM at $0.11640. The price was rising."],
    [{}, "Bought $10 of XLM at $0.11630. The price was rising."],
    [{ intentSide: "short", asked: parseTokenAmount(125_000_000n), rationale: "downtrend" }, "Bet $12.50 on XLM falling, at $0.11630. The price was falling."],
    [{ intentKind: "reduce", asked: undefined, fill: fill(), rationale: "close long on mode=ReduceOnly" }, "Sold $10 of XLM at $0.11640. It had hit its own brake."],
    [{ intentKind: "reduce", intentSide: "short", fill: fill({ side: "short" }), rationale: "close short on basis converged" }, "Closed its $10 bet at $0.11640. The gap had closed."],
    [{ intentKind: "set-mode", intentTo: "ReduceOnly", rationale: "daily loss 0.6 > cap 0.5" }, "Switched itself to closing only. The loss went past its own brake."],
    [{ intentKind: "set-mode", intentTo: "Stopped" }, "Locked itself. Only you can restart it."],
    [{ verdictKind: "blocked" }, "Tried a $10 trade and was refused. It was outside your rules."],
    [{ txStatus: "FAILED" }, "Tried a $10 trade and was refused. It was outside your rules."],
    [{ intentKind: "hold" }, null],
  ])("%o", (over, words) => {
    expect(say(over)).toBe(words);
  });

  it("marks trades for the chart, and nothing else", () => {
    expect(actOf(decision({}))?.trade).toBe("bought");
    expect(actOf(decision({ intentKind: "set-mode", intentTo: "Stopped" }))?.trade).toBeNull();
    expect(actOf(decision({ verdictKind: "blocked" }))?.trade).toBeNull();
  });
});
