import { defaultTrendConfig, hasExecFeeReserveForOpen } from "@redline/core";
import { describe, expect, it } from "vitest";
import { changesBetween, depositProblem, draftFromWords, feeProblem, FINER_RULES, LEAST_TO_TRADE, limitsOf, NEW_DRAFT, readAmount, readFinerRule, toTokens, TRADE_SIZE, type Rules } from "./rules";

describe("the owner's rules as the contract takes them", () => {
  it("sets both size limits to the one line, and the agent's brake to one amount", () => {
    expect(limitsOf(NEW_DRAFT, true)).toEqual({
      maxOrderNotional: "200000000",
      maxPositionNotional: "200000000",
      maxLeverageBps: 50_000,
      expiresInLedgers: 518_400,
      heartbeatLedgers: 12,
      unwindBounty: "1000000",
      maxDailyLoss: "5000000",
      maxDrawdownBps: 250,
      includeLending: true,
      includeRefinancer: true,
    });
  });

  it("never lets the share-of-worth brake trip before the amount the owner chose", () => {
    for (const deposit of [3.5, 5, 20, 33.33, 50]) {
      const { maxDrawdownBps } = limitsOf({ ...NEW_DRAFT, deposit, brake: 0.5 }, true);
      expect((deposit * maxDrawdownBps!) / 10_000).toBeGreaterThanOrEqual(0.5);
    }
    expect(limitsOf({ ...NEW_DRAFT, deposit: 0 }, true).maxDrawdownBps).toBe(10_000);
  });

  it("leaves lending out of practice, where there are no pools", () => {
    expect(limitsOf(NEW_DRAFT, false)).toMatchObject({ includeLending: false, includeRefinancer: false });
  });

  it("sends only what the owner changed", () => {
    const before: Rules = NEW_DRAFT;
    expect(changesBetween(before, before, 20)).toEqual({});
    expect(changesBetween(before, { ...before, limit: 12.5 }, 20)).toEqual({
      maxOrderNotional: "125000000", maxPositionNotional: "125000000",
    });
    expect(changesBetween(before, { ...before, brake: 1 }, 10)).toEqual({ maxDailyLoss: "10000000", maxDrawdownBps: 1_000 });
  });

  it("quotes the strategies' own trade size and the least they can trade with", () => {
    const { orderNotional, orderMargin } = defaultTrendConfig("" as Parameters<typeof defaultTrendConfig>[0]);
    expect(toTokens(TRADE_SIZE)).toBe(orderNotional);
    const canOpen = (dollars: number) =>
      hasExecFeeReserveForOpen(toTokens(dollars) as unknown as typeof orderMargin, orderMargin, 1);
    expect([canOpen(LEAST_TO_TRADE), canOpen(LEAST_TO_TRADE - 0.01)]).toEqual([true, false]);
  });
});

it("shows the brake that would trip first when AI drafts two", () => {
  const limits = {
    maxOrderNotional: toTokens(60), maxPositionNotional: toTokens(60), maxLeverageBps: 30_000, expiresInLedgers: 17_280,
    heartbeatLedgers: 12, unwindBounty: toTokens(0.1), maxDailyLoss: toTokens(25), maxDrawdownBps: 1_000,
  };
  const draft = { strategyKind: "hedge", deposit: toTokens(35), limits, defaulted: [], notes: [], provider: "", model: "" };
  expect(draftFromWords(draft)).toMatchObject({ brake: 3.5, limit: 60, deposit: 35, days: 1, silence: 60 });
});

it.each([["20", 20], ["$12.5", 12.5], [".5", 0.5], ["7.", 7], ["1,000", 1_000], ["$12,345,678.9", 12_345_678.9], ["", null], ["1,5", null], ["1,0000", null], ["10,00.5", null], ["-3", null], ["1e3", null]])(
  "reads %j as %j", (typed, amount) => expect(readAmount(typed)).toBe(amount),
);

it("says how much the wallet has when a deposit is too big", () => {
  expect(depositProblem(60, 50)).toBe("Your wallet has $50.00. Put in that much or less.");
  expect(depositProblem(50, 50)).toBeNull();
  expect(depositProblem(60, null)).toBeNull();
});

it("keeps the thank-you fee below what goes in, so closing the account always leaves the owner something", () => {
  expect(feeProblem(0.1, 20)).toBeNull();
  expect(feeProblem(19.99, 20)).toBeNull();
  expect(feeProblem(20, 20)).toBe("The $20.00 thank-you fee would take everything you put in. Make it less than $20.00.");
  expect(feeProblem(1_500, 20)).toMatch(/^The \$1,500\.00 thank-you fee/);
  expect(feeProblem(0.1, 0)).toBeNull();
});

it("says what the most is for a rule that goes past it", () => {
  const brake = FINER_RULES.find(({ name }) => name === "brake")!;
  expect(readFinerRule(brake, "2,000,000")).toBe("At most $1,000,000.");
  expect(readFinerRule(brake, "1,000.5")).toBe(1_000.5);
});
