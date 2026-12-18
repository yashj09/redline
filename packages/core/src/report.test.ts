import { describe, expect, it } from "vitest";
import { Keypair } from "@stellar/stellar-sdk";
import {
  DEFAULT_REPORT_EXPIRY_SECONDS,
  REPORT_BODY_BYTES,
  SIGNED_REPORT_BYTES,
  decodeReport,
  encodeReport,
  reportAt,
  signReport,
  type ReportFields,
} from "./report.js";
import {
  parseFeedId,
  parsePrice18,
  parseUnixSeconds,
  type FeedId,
  type Price18,
  type PriceTick,
  type UnixSeconds,
} from "./domain.js";

const XLM_USD_FEED = parseFeedId(
  "000358cb12b1f5bbeca8b5b4666025a40b15520af1f82516ee2fb9a335055e9a",
);

// Shared deterministic vector verified identically in contracts/verifier tests.
const VECTOR_SEED = Uint8Array.from({ length: 32 }, (_, i) => i + 1);
const VECTOR_PUBKEY_HEX =
  "79b5562e8fe654f94078b112e8a98ba7901f853ae695bed7e0e3910bad049664";
const VECTOR_BODY_HEX =
  "000358cb12b1f5bbeca8b5b4666025a40b15520af1f82516ee2fb9a335055e9a" +
  "0000000000000000000000000000000000000000000000000000000067636200" +
  "0000000000000000000000000000000000000000000000000000000067636200" +
  "0000000000000000000000000000000000000000000000000000000000000000" +
  "0000000000000000000000000000000000000000000000000000000000000000" +
  "00000000000000000000000000000000000000000000000000000000678aef00" +
  "00000000000000000000000000000000000000000000000003782dace9d90000" +
  "0000000000000000000000000000000000000000000000000377d2b9d95ec000" +
  "0000000000000000000000000000000000000000000000000378889ffa534000";
const VECTOR_SIG_HEX =
  "462b7b0578215508b49d9e50310fd2879608311640bf0db2946ce7aefd5a4dd9" +
  "f014501d972897b13b7f9fe678791e5aef0b3884523b5710726acb68518a2107";

function sampleFields(overrides: Partial<ReportFields> = {}): ReportFields {
  return {
    feedId: XLM_USD_FEED,
    validFrom: parseUnixSeconds(1_734_566_400),
    observations: parseUnixSeconds(1_734_566_400),
    expiresAt: parseUnixSeconds(1_737_158_400),
    price: parsePrice18(250_000_000_000_000_000n),
    bid: parsePrice18(249_900_000_000_000_000n),
    ask: parsePrice18(250_100_000_000_000_000n),
    ...overrides,
  };
}

describe("report encoder", () => {
  it("encodes 288 bytes and roundtrips through decodeReport", () => {
    const fields = sampleFields();
    const body = encodeReport(fields);
    expect(body.length).toBe(REPORT_BODY_BYTES);
    expect(decodeReport(body)).toEqual(fields);
  });

  it("matches the shared deterministic test vector and valid ed25519 signature", () => {
    const fields = sampleFields();
    const body = encodeReport(fields);
    const signed = signReport(body, VECTOR_SEED);

    expect(signed.length).toBe(SIGNED_REPORT_BYTES);
    expect(Buffer.from(body).toString("hex")).toBe(VECTOR_BODY_HEX);
    expect(Buffer.from(signed.subarray(REPORT_BODY_BYTES)).toString("hex")).toBe(VECTOR_SIG_HEX);

    const kp = Keypair.fromRawEd25519Seed(Buffer.from(VECTOR_SEED));
    expect(Buffer.from(kp.rawPublicKey()).toString("hex")).toBe(VECTOR_PUBKEY_HEX);
    expect(kp.verify(Buffer.from(body), Buffer.from(signed.subarray(REPORT_BODY_BYTES)))).toBe(true);
  });

  it("enforces zero padding on u32 and fee words", () => {
    const body = encodeReport(sampleFields());

    // Words 3 and 4 (nativeFee, linkFee) must be all zero
    expect(body.subarray(96, 160).every((b) => b === 0)).toBe(true);
    // Upper 28 bytes of words 1, 2, 5 must be zero
    expect(body.subarray(32, 60).every((b) => b === 0)).toBe(true);
    expect(body.subarray(64, 92).every((b) => b === 0)).toBe(true);
    expect(body.subarray(160, 188).every((b) => b === 0)).toBe(true);

    // Non-zero padding in validFrom word must be rejected by decodeReport
    const badPad = new Uint8Array(body);
    badPad[32] = 1;
    expect(() => decodeReport(badPad)).toThrow(/padding/i);

    // Non-zero nativeFee word must be rejected
    const badFee = new Uint8Array(body);
    badFee[127] = 1;
    expect(() => decodeReport(badFee)).toThrow(/nativeFee/i);

    // Non-zero int192 sign-extension byte must be rejected
    const badPricePad = new Uint8Array(body);
    badPricePad[192] = 0x01;
    expect(() => decodeReport(badPricePad)).toThrow(/padding/i);
  });

  it("rejects bid > ask, non-positive prices, u32/i128 overflows, and bad feedId", () => {
    expect(() =>
      encodeReport(
        sampleFields({
          bid: parsePrice18(260_000_000_000_000_000n),
          ask: parsePrice18(250_000_000_000_000_000n),
        }),
      ),
    ).toThrow(/bid/i);

    expect(() => encodeReport(sampleFields({ price: 0n as Price18 }))).toThrow();
    expect(() => encodeReport(sampleFields({ bid: -1n as Price18 }))).toThrow();
    expect(() => encodeReport(sampleFields({ ask: 0n as Price18 }))).toThrow();
    expect(() => encodeReport(sampleFields({ price: (1n << 127n) as Price18 }))).toThrow();
    expect(() => encodeReport(sampleFields({ validFrom: 0x1_0000_0000 as UnixSeconds }))).toThrow();
    expect(() => encodeReport(sampleFields({ observations: -1 as UnixSeconds }))).toThrow();
    expect(() => encodeReport(sampleFields({ feedId: ("0001" + "0".repeat(60)) as FeedId }))).toThrow();

    // Negative int192 in decoded bytes must fail
    const negBody = encodeReport(sampleFields());
    negBody.fill(0xff, 192, 224);
    expect(() => decodeReport(negBody)).toThrow(/positive/i);

    // Wrong byte lengths must fail
    expect(() => decodeReport(new Uint8Array(287))).toThrow();
    expect(() => signReport(new Uint8Array(287), VECTOR_SEED)).toThrow();
    expect(() => signReport(encodeReport(sampleFields()), new Uint8Array(31))).toThrow();
  });

  it("reportAt aligns validFrom and observations to ledgerCloseTime and expires in 30 days", () => {
    const tick: PriceTick = {
      feedId: XLM_USD_FEED,
      price: parsePrice18(250_000_000_000_000_000n),
      bid: parsePrice18(249_900_000_000_000_000n),
      ask: parsePrice18(250_100_000_000_000_000n),
      observedAt: parseUnixSeconds(1_734_566_395),
      source: "live",
    };
    const ledgerCloseTime = parseUnixSeconds(1_734_566_400);
    const fields = reportAt(tick, ledgerCloseTime);
    expect(fields.validFrom).toBe(ledgerCloseTime);
    expect(fields.observations).toBe(ledgerCloseTime);
    expect(fields.expiresAt).toBe(ledgerCloseTime + DEFAULT_REPORT_EXPIRY_SECONDS);
    expect(fields.price).toBe(tick.price);
    expect(fields.bid).toBe(tick.bid);
    expect(fields.ask).toBe(tick.ask);
  });
});
