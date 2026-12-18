import { describe, expect, it } from "vitest";
import { Keypair } from "@stellar/stellar-sdk";
import {
  MODES,
  RUN_MODES,
  canSetMode,
  parseAccountId,
  parseAddress,
  parseBps,
  parseContractId,
  parseFeedId,
  parseLedgerSeq,
  parsePrice18,
  parseRatio18,
  parseStrategyId,
  parseTokenAmount,
  parseTxHash,
  parseUnixSeconds,
  type Lifecycle,
  type Mode,
} from "./domain.js";

const VALID_ACCOUNT = Keypair.fromRawEd25519Seed(Buffer.alloc(32, 7)).publicKey();
const VALID_CONTRACT = "CAQCFVLOBK5GIULPNZRGATJJMIZL5BSP7X5YJVMGCPTUEPFM4AVSRCJU";
const VALID_FEED_ID = "000358cb12b1f5bbeca8b5b4666025a40b15520af1f82516ee2fb9a335055e9a";
const VALID_TX_HASH = "a".repeat(64);

describe("domain parsers", () => {
  it("parses valid AccountId, ContractId, and Address", () => {
    expect(parseAccountId(VALID_ACCOUNT)).toBe(VALID_ACCOUNT);
    expect(parseContractId(VALID_CONTRACT)).toBe(VALID_CONTRACT);
    expect(parseAddress(VALID_ACCOUNT)).toBe(VALID_ACCOUNT);
    expect(parseAddress(VALID_CONTRACT)).toBe(VALID_CONTRACT);

    expect(() => parseAccountId(VALID_CONTRACT)).toThrow();
    expect(() => parseAccountId("GNOTVALID")).toThrow();
    expect(() => parseContractId(VALID_ACCOUNT)).toThrow();
    expect(() => parseContractId("CNOTVALID")).toThrow();
    expect(() => parseAddress("INVALID")).toThrow();
  });

  it("parses TokenAmount, Price18, and Ratio18 within bounds", () => {
    expect(parseTokenAmount(10_000_000n)).toBe(10_000_000n);
    expect(parseTokenAmount("10000000")).toBe(10_000_000n);
    expect(parseTokenAmount(0)).toBe(0n);
    expect(parseTokenAmount(-500n)).toBe(-500n);
    expect(() => parseTokenAmount(1.5)).toThrow();
    expect(() => parseTokenAmount("12.34")).toThrow();
    expect(() => parseTokenAmount(1n << 127n)).toThrow();

    expect(parsePrice18(250_000_000_000_000_000n)).toBe(250_000_000_000_000_000n);
    expect(() => parsePrice18(0n)).toThrow();
    expect(() => parsePrice18(-1n)).toThrow();
    expect(() => parsePrice18(1n << 127n)).toThrow();

    expect(parseRatio18(500_000_000_000_000_000n)).toBe(500_000_000_000_000_000n);
    expect(() => parseRatio18(1n << 127n)).toThrow();
  });

  it("parses Bps, LedgerSeq, UnixSeconds, FeedId, StrategyId, TxHash", () => {
    expect(parseBps(50_000)).toBe(50_000);
    expect(parseBps(0)).toBe(0);
    expect(() => parseBps(-1)).toThrow();
    expect(() => parseBps(1.2)).toThrow();
    expect(() => parseBps(0x1_0000_0000)).toThrow();

    expect(parseLedgerSeq(6_300_000)).toBe(6_300_000);
    expect(() => parseLedgerSeq(-1)).toThrow();
    expect(() => parseLedgerSeq(0x1_0000_0000)).toThrow();

    expect(parseUnixSeconds(1_734_566_400)).toBe(1_734_566_400);
    expect(() => parseUnixSeconds(-1)).toThrow();
    expect(() => parseUnixSeconds(1.5)).toThrow();

    expect(parseFeedId(VALID_FEED_ID)).toBe(VALID_FEED_ID);
    expect(() => parseFeedId(VALID_FEED_ID.toUpperCase())).toThrow();
    expect(() => parseFeedId("0002" + "0".repeat(60))).toThrow();
    expect(() => parseFeedId("0003" + "0".repeat(58))).toThrow();

    expect(parseStrategyId("trend-follower-1")).toBe("trend-follower-1");
    expect(() => parseStrategyId("")).toThrow();
    expect(() => parseStrategyId("Bad Space")).toThrow();

    expect(parseTxHash(VALID_TX_HASH)).toBe(VALID_TX_HASH);
    expect(() => parseTxHash("A".repeat(64))).toThrow();
    expect(() => parseTxHash("a".repeat(63))).toThrow();
  });
});

describe("canSetMode", () => {
  it("enforces strictness ranking for agent and allows owner any mode while Active", () => {
    expect(MODES).toEqual(["Normal", "ReduceOnly", "Paused", "Stopped"]);

    for (let i = 0; i < MODES.length; i++) {
      for (let j = 0; j < MODES.length; j++) {
        const from = MODES[i] as Mode;
        const to = MODES[j] as Mode;
        expect(canSetMode("owner", from, to, "Active")).toBe(true);
        expect(canSetMode("agent", from, to, "Active")).toBe(j >= i);
      }
    }
  });

  it("forbids all transitions when Killed or Unwound", () => {
    const terminal: Lifecycle[] = ["Killed", "Unwound"];
    for (const lifecycle of terminal) {
      for (const from of MODES) {
        for (const to of MODES) {
          expect(canSetMode("owner", from, to, lifecycle)).toBe(false);
          expect(canSetMode("agent", from, to, lifecycle)).toBe(false);
        }
      }
    }
  });
});

describe("RUN_MODES registry", () => {
  it("exposes all four modes with expected execution and key requirements", () => {
    expect(RUN_MODES.replay).toEqual({ prices: "replay", execution: "simulated", needsKeys: false, network: "none" });
    expect(RUN_MODES.paper).toEqual({ prices: "live", execution: "simulated", needsKeys: false, network: "testnet" });
    expect(RUN_MODES.live).toEqual({ prices: "live", execution: "testnet", needsKeys: true, network: "testnet" });
    expect(RUN_MODES.shadow).toEqual({ prices: "mainnet", execution: "none", needsKeys: false, network: "mainnet-read" });
  });
});
