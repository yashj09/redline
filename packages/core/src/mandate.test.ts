import { describe, expect, it } from "vitest";
import { Keypair } from "@stellar/stellar-sdk";
import { parseContractId, parseFeedId, parseTokenAmount } from "./domain.js";
import {
  decodeLifecycle,
  decodeMode,
  decodeUnwindReason,
  parseMandateState,
} from "./mandate.js";
import { decodeDiagnosticContractError, extractContractErrorCode, formatContractError } from "./stellar.js";

const MARKET_ID = parseContractId("CAJ3A5JMM223OKDKEHWCKX43JHNPEMMWW5UHYIKZOW4SYEPWP5LKH5XP");
const MANDATE_ID = parseContractId("CCVHJS4CY7GR76WGSJRPBFWVKF4IQ33ANHR7CDBT5D4JBMANDZQA64GW");
const TOKEN_ID = parseContractId("CAQCFVLOBK5GIULPNZRGATJJMIZL5BSP7X5YJVMGCPTUEPFM4AVSRCJU");
const ROUTER_ID = parseContractId("CCJYFUSI33Q3YTVOL3P6LO4SWEXKG55VEDTMPTNFWHFMBFY4WYBC4DXY");
const FEED_ID = parseFeedId("000358cb12b1f5bbeca8b5b4666025a40b15520af1f82516ee2fb9a335055e9a");

describe("mandate state decoding and error formatting", () => {
  it("parses raw Soroban MandateState into the typed Mandate domain model", () => {
    const owner = Keypair.random().publicKey();
    const agent = Keypair.random().publicKey();

    const mandate = parseMandateState(
      MANDATE_ID,
      {
        owner,
        agent,
        token: TOKEN_ID,
        router: ROUTER_ID,
        mode: 0,
        lifecycle: ["Active"],
        last_heartbeat_ledger: 123_456,
        limits: {
          venues: [["Perp", MARKET_ID]],
          max_order_notional: 200_000_000n,
          max_position_notional: 400_000_000n,
          max_leverage_bps: 50_000,
          expires_at_ledger: 173_456,
          heartbeat_ledgers: 60,
          unwind_bounty: 1_000_000n,
        },
      },
      { perpMetadata: { [MARKET_ID]: { feedId: FEED_ID, symbol: "XLM-USD" } } },
    );

    expect(mandate.id).toBe(MANDATE_ID);
    expect(mandate.owner).toBe(owner);
    expect(mandate.agent).toBe(agent);
    expect(mandate.mode).toBe("Normal");
    expect(mandate.lifecycle).toBe("Active");
    expect(mandate.lastHeartbeatLedger).toBe(123_456);
    expect(mandate.limits.maxOrderNotional).toBe(parseTokenAmount(200_000_000n));
    expect(mandate.limits.venues).toEqual([
      { kind: "perp", market: MARKET_ID, feedId: FEED_ID, symbol: "XLM-USD" },
    ]);
  });

  it("decodes Soroban enum shapes for Mode, Lifecycle, and UnwindReason", () => {
    expect(decodeMode(0)).toBe("Normal");
    expect(decodeMode(1)).toBe("ReduceOnly");
    expect(decodeMode(2)).toBe("Paused");
    expect(decodeMode(3)).toBe("Stopped");
    expect(decodeMode(["ReduceOnly"])).toBe("ReduceOnly");

    expect(decodeLifecycle(["Active"])).toBe("Active");
    expect(decodeLifecycle(["Killed"])).toBe("Killed");
    expect(decodeLifecycle(["Unwound"])).toBe("Unwound");

    expect(decodeUnwindReason(null)).toBeNull();
    expect(decodeUnwindReason(undefined)).toBeNull();
    expect(decodeUnwindReason(["HeartbeatLapsed"])).toBe("HeartbeatLapsed");
  });

  it("extracts and names Mandate and Zenex contract errors", () => {
    expect(extractContractErrorCode("HostError: Error(Contract, #7)")).toBe(7);
    expect(formatContractError(7)).toBe("#7 OrderTooLarge");
    expect(formatContractError(720)).toBe("#720 PositionNotFound");
    expect(formatContractError(721)).toBe("#721 NotionalLocked");
  });

  it("does not read the token contract's #10 as the Mandate's Expired", () => {
    // From testnet: a deposit larger than the owner's USDC. The token raises #10, then the Mandate re-raises it.
    const raisedByToken =
      "AAAAAAAAAAAAAAABICLVbgq6ZFFvbmJgTSliMr6GT/37hNWGE+dCPKzgKygAAAACAAAAAAAAAAIAAAAPAAAABWVycm9yAAAAAAAAAgAAAAAAAAAKAAAAEAAAAAEAAAAEAAAADgAAADFyZXN1bHRpbmcgYmFsYW5jZSBpcyBub3Qgd2l0aGluIHRoZSBhbGxvd2VkIHJhbmdlAAAAAAAABgAAAAAAAAAAAAAABv/8coI6S0BhAAAABn//////////";
    const raisedAgainByMandate =
      "AAAAAAAAAAAAAAABqAEx/ujaU8XTK9mGYuFi+RNivIPvZ0CQTRnGQ5LAVK4AAAACAAAAAAAAAAIAAAAPAAAABWVycm9yAAAAAAAAAgAAAAAAAAAKAAAAEAAAAAEAAAADAAAADgAAABRjb250cmFjdCBjYWxsIGZhaWxlZAAAAA8AAAAIdHJhbnNmZXIAAAAQAAAAAQAAAAMAAAASAAAAAAAAAAD90TznkA720olDzlQbvu+Yw4u6cDHFVBvvwCaEdxrLbAAAABIAAAABqAEx/ujaU8XTK9mGYuFi+RNivIPvZ0CQTRnGQ5LAVK4AAAAKAAAAAAAAAAAAA41+pMaAAA==";

    expect(decodeDiagnosticContractError([raisedByToken, raisedAgainByMandate])).toEqual({
      contractErrorCode: null,
      details: ["token contract #10: not enough balance"],
    });
    expect(decodeDiagnosticContractError([raisedAgainByMandate]).contractErrorCode).toBe(10);
  });
});
