import { xdr } from "@stellar/stellar-sdk";
import { expect, it } from "vitest";
import {
  parseContractId, parseFeedId, parseTokenAmount, parseTxHash, parseUnixSeconds, type Intent, type Mandate,
} from "../domain.js";
import { MandateClient } from "../mandate.js";
import { decimalToPrice18 } from "../prices/decimal.js";
import { createEphemeralSigner, type StellarClient, type TxSubmissionResult } from "../stellar.js";
import { ZenexVenueAdapter } from "./zenex.js";

const MARKET = parseContractId("CAJ3A5JMM223OKDKEHWCKX43JHNPEMMWW5UHYIKZOW4SYEPWP5LKH5XP");
const MANDATE_ID = parseContractId("CDFABABG4VHE2QTFKYY3DZC6MXVVCUNCK2LXSU3B6PR24QUALVZZCKSM");
const FEED = parseFeedId("000358cb12b1f5bbeca8b5b4666025a40b15520af1f82516ee2fb9a335055e9a");
const NOW = parseUnixSeconds(1_797_771_301);
const PRICE = decimalToPrice18("0.12");
const TICK = { feedId: FEED, price: PRICE, bid: PRICE, ask: PRICE, observedAt: NOW, source: "live" } as const;

/** Market events as testnet recorded them, in transactions 46478319 and 651adfb3. */
const OPEN_FILL =
  "AAAAAAAAAAETsHUsZrW3KGoh7CVfm0na8jGWt2h8IVl1uSwR9n9WowAAAAEAAAAAAAAABAAAAA8AAAAJb3Blbl9maWxsAAAAAAAAEgAAAAHKAIAm5U5NQmVWMbHkXmXrUVGiVpd5U2Hz465CgF1zkQAAAAMAAAAFAAAAAAAAAAEAAAARAAAAAQAAAAcAAAAPAAAACGJhc2VfZmVlAAAACgAAAAAAAAAAAAAAAAAA6mAAAAAPAAAACmltcGFjdF9mZWUAAAAAAAoAAAAAAAAAAAAAAAAAAABkAAAADwAAAAZrZWVwZXIAAAAAABIAAAABygCAJuVOTUJlVjGx5F5l61FRolaXeVNh8+OuQoBdc5EAAAAPAAAABm1hcmdpbgAAAAAACgAAAAAAAAAAAAAAAAHJw4AAAAAPAAAACG5vdGlvbmFsAAAACgAAAAAAAAAAAAAAAAX14QAAAAAPAAAABXByaWNlAAAAAAAACgAAAAAAAAAAAabpO4jWiAAAAAAPAAAABnRva2VucwAAAAAACgAAAAAAAAAAAAAAADISUtQ=";
const CLOSE_FILL =
  "AAAAAAAAAAETsHUsZrW3KGoh7CVfm0na8jGWt2h8IVl1uSwR9n9WowAAAAEAAAAAAAAABAAAAA8AAAAKY2xvc2VfZmlsbAAAAAAAEgAAAAHKAIAm5U5NQmVWMbHkXmXrUVGiVpd5U2Hz465CgF1zkQAAAAMAAAAGAAAAAAAAAAEAAAARAAAAAQAAAAwAAAAPAAAACGJhZF9kZWJ0AAAACgAAAAAAAAAAAAAAAAAAAAAAAAAPAAAACGJhc2VfZmVlAAAACgAAAAAAAAAAAAAAAAAAnEAAAAAPAAAACWJvcnJvd2luZwAAAAAAAAoAAAAAAAAAAAAAAAAAAAABAAAADwAAAAdmdW5kaW5nAAAAAAoAAAAAAAAAAAAAAAAAAAACAAAADwAAAAppbXBhY3RfZmVlAAAAAAAKAAAAAAAAAAAAAAAAAAAAZAAAAA8AAAAGa2VlcGVyAAAAAAASAAAAAcoAgCblTk1CZVYxseReZetRUaJWl3lTYfPjrkKAXXORAAAADwAAAAZtYXJnaW4AAAAAAAoAAAAAAAAAAAAAAAAByNi8AAAADwAAAAhub3Rpb25hbAAAAAoAAAAAAAAAAAAAAAAF9eEAAAAADwAAAANwbmwAAAAACgAAAAAAAAAAAAAAAAAR7coAAAAPAAAABXByaWNlAAAAAAAACgAAAAAAAAAAAavhVcF7QIAAAAAPAAAACHJldHVybmVkAAAACgAAAAAAAAAAAAAAAAHaKd8AAAAPAAAABnRva2VucwAAAAAACgAAAAAAAAAAAAAAADISUtQ=";

const landed = (...events: string[]): TxSubmissionResult => ({
  txHash: parseTxHash("a".repeat(64)),
  status: "SUCCESS",
  events: events.map((event) => xdr.ContractEvent.fromXDR(event, "base64")),
});

async function execute(intent: Exclude<Intent, { kind: "hold" }>, result: TxSubmissionResult) {
  const stellar = {
    buildSignedPriceReport: async () => ({ signed: new Uint8Array(352), closeTime: NOW }),
    submitOperation: async () => result,
  } as unknown as StellarClient;
  const adapter = new ZenexVenueAdapter({
    venue: { kind: "perp", market: MARKET, feedId: FEED, symbol: "XLM-USD" },
    stellar,
    mandateClient: new MandateClient(stellar, MANDATE_ID),
    agentSigner: createEphemeralSigner(),
    reportSignerSeed: new Uint8Array(32),
  });
  return adapter.execute({} as Mandate, intent, TICK);
}

const OPEN: Exclude<Intent, { kind: "hold" }> = {
  kind: "open", market: MARKET, side: "long",
  notional: parseTokenAmount(100_000_000n), margin: parseTokenAmount(30_000_000n),
};

it("reports the price and size the market filled, not the ones the agent asked for", async () => {
  expect(await execute(OPEN, landed(OPEN_FILL))).toMatchObject({
    kind: "submitted", status: "SUCCESS", fillPrice: 119_038_882_080_000_000n, fillNotional: 100_000_000n,
  });
  const close = { kind: "reduce", market: MARKET, side: "long", notional: "all" } as const;
  expect(await execute(close, landed(CLOSE_FILL))).toMatchObject({
    fillPrice: 120_437_573_490_000_000n, fillNotional: 100_000_000n,
  });
});

it("reports no fill for a failed trade or for anything that is not a trade", async () => {
  const failed = { txHash: parseTxHash("b".repeat(64)), status: "FAILED", error: "Contract error #7" } as const;
  expect(await execute(OPEN, failed)).toEqual({ kind: "submitted", ...failed });
  expect(await execute({ kind: "set-mode", to: "Stopped" }, landed())).not.toHaveProperty("fillPrice");
});
