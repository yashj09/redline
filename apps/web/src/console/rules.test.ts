import { describe, expect, it } from "vitest";
import { parseTokenAmount } from "../lib/wire";
import { checkRules, DEFAULT_RULES, retarget, toInput } from "./rules";

describe("the rules form", () => {
  it("turns the default rules into the limits the contract takes", () => {
    expect(checkRules(DEFAULT_RULES)).toEqual({
      ok: true,
      deposit: "200000000",
      limits: {
        maxOrderNotional: "200000000",
        maxPositionNotional: "200000000",
        maxLeverageBps: 50_000,
        expiresInLedgers: 17_280,
        heartbeatLedgers: 12,
        unwindBounty: "1000000",
        maxDailyLoss: "5000000",
        maxDrawdownBps: 250,
      },
    });
  });

  it.each([
    [{ maxOrder: "0" }, "maxOrder"],
    [{ maxOrder: "20.01" }, "maxOrder"],
    [{ maxDailyLoss: "half" }, "maxDailyLoss"],
    [{ maxLeverage: "" }, "maxLeverage"],
    [{ maxLeverage: "51" }, "maxLeverage"],
    [{ checkIn: "2" }, "checkIn"],
    [{ expiry: "20.5" }, "expiry"],
    [{ maxDrawdown: "0" }, "maxDrawdown"],
  ])("refuses %o and names the field", (change, field) => {
    const checked = checkRules({ ...DEFAULT_RULES, ...change });
    expect(checked.ok ? [] : Object.keys(checked.errors)).toEqual([field]);
  });

  it("allows an account with no deposit and no fee", () => {
    expect(checkRules({ ...DEFAULT_RULES, deposit: "0", fee: "0" })).toMatchObject({ ok: true, deposit: null });
  });

  it("moves defaults to the new strategy but keeps what the owner typed", () => {
    const typed = { ...DEFAULT_RULES, maxOrder: "15" };
    const hedge = retarget(typed, "trend", "hedge");
    expect(hedge).toMatchObject({ maxOrder: "15", maxPosition: "100", maxDailyLoss: "25" });
    expect(retarget(hedge, "hedge", "trend")).toEqual(typed);
  });

  it("writes amounts back without trailing zeros", () => {
    expect(["200000000", "5000000", "1"].map((raw) => toInput(parseTokenAmount(raw)))).toEqual(["20", "0.5", "0.0000001"]);
  });
});
