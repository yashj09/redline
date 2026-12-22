import { describe, expect, it } from "vitest";
import {
  decimalToPrice18,
  parseContractId,
  parseFeedId,
  parseStrategyId,
  parseTokenAmount,
  parseTxHash,
  parseUnixSeconds,
  type Decision,
} from "@redline/core";
import { getBoolFlag, getNumberFlag, getStringFlag, parseCliArgs, parseUsdcToStroops } from "./args.js";
import { formatDecisionLine, formatUsdc } from "./format.js";

const MARKET = parseContractId("CAJ3A5JMM223OKDKEHWCKX43JHNPEMMWW5UHYIKZOW4SYEPWP5LKH5XP");
const MANDATE = parseContractId("CCVHJS4CY7GR76WGSJRPBFWVKF4IQ33ANHR7CDBT5D4JBMANDZQA64GW");
const FEED = parseFeedId("000358cb12b1f5bbeca8b5b4666025a40b15520af1f82516ee2fb9a335055e9a");

describe("CLI arg parsing and output formatting", () => {
  it("parses flags, boolean switches, and USDC amounts", () => {
    const parsed = parseCliArgs([
      "run",
      "--mode",
      "live",
      "--mandate",
      "day3",
      "--scenario=round-trip",
      "--interval",
      "5",
      "--until-round-trip",
    ]);
    expect(parsed.command).toBe("run");
    expect(getStringFlag(parsed.flags, "mode")).toBe("live");
    expect(getStringFlag(parsed.flags, "mandate")).toBe("day3");
    expect(getStringFlag(parsed.flags, "scenario")).toBe("round-trip");
    expect(getNumberFlag(parsed.flags, "interval")).toBe(5);
    expect(getBoolFlag(parsed.flags, "until-round-trip")).toBe(true);

    expect(parseUsdcToStroops("20")).toBe(200_000_000n);
    expect(parseUsdcToStroops("15.25")).toBe(152_500_000n);
    expect(formatUsdc(parseTokenAmount(200_000_000n), 2)).toBe("20.00 USDC");
  });

  it("formats a decision line with scenario tag and testnet explorer tx link", () => {
    const txHash = parseTxHash("a".repeat(64));
    const decision: Decision = {
      id: "d-000001",
      at: parseUnixSeconds(1_797_770_000),
      mandate: MANDATE,
      strategy: parseStrategyId("trend-follower"),
      runMode: "live",
      observation: {
        spot: null,
        perp: null,
        tick: {
          feedId: FEED,
          price: decimalToPrice18("0.1200"),
          bid: decimalToPrice18("0.1199"),
          ask: decimalToPrice18("0.1201"),
          observedAt: parseUnixSeconds(1_797_770_000),
          source: "scenario",
          scenario: "round-trip",
        },
        positions: [],
        equity: parseTokenAmount(200_000_000n),
        mode: "Normal",
      },
      intent: {
        kind: "open",
        market: MARKET,
        side: "long",
        notional: parseTokenAmount(100_000_000n),
        margin: parseTokenAmount(30_000_000n),
      },
      rationale: "uptrend",
      verdict: { kind: "allowed" },
      outcome: { kind: "submitted", txHash, status: "SUCCESS" },
    };

    const line = formatDecisionLine(decision);
    expect(line).toContain("mode=Normal");
    expect(line).toContain("scenario:round-trip");
    expect(line).toContain("open(long");
    expect(line).toContain(`https://stellar.expert/explorer/testnet/tx/${txHash}`);
  });
});
