import { Keypair } from "@stellar/stellar-sdk";
import {
  type FeedId,
  type Price18,
  type PriceTick,
  type UnixSeconds,
  parseFeedId,
  parsePrice18,
  parseUnixSeconds,
} from "./domain.js";

export const WORD_BYTES = 32;
export const REPORT_WORDS = 9;
export const REPORT_BODY_BYTES = WORD_BYTES * REPORT_WORDS; // 288
export const REPORT_SIG_BYTES = 64;
export const SIGNED_REPORT_BYTES = REPORT_BODY_BYTES + REPORT_SIG_BYTES; // 352
export const DEFAULT_REPORT_EXPIRY_SECONDS = 30 * 24 * 60 * 60;

const MAX_U32 = 0xffff_ffff;
const MAX_I128 = (1n << 127n) - 1n;
const MAX_INT192 = (1n << 191n) - 1n;

export interface ReportFields {
  feedId: FeedId;
  validFrom: UnixSeconds;
  observations: UnixSeconds;
  expiresAt: UnixSeconds;
  price: Price18;
  bid: Price18;
  ask: Price18;
}

function writeU32Word(buf: Uint8Array, wordIndex: number, value: number, label: string): void {
  if (!Number.isSafeInteger(value) || value < 0 || value > MAX_U32) {
    throw new RangeError(`${label} must be a u32 integer, got ${value}`);
  }
  const offset = wordIndex * WORD_BYTES;
  const view = new DataView(buf.buffer, buf.byteOffset + offset + 28, 4);
  view.setUint32(0, value, false);
}

function readU32Word(buf: Uint8Array, wordIndex: number, label: string): number {
  const offset = wordIndex * WORD_BYTES;
  for (let i = 0; i < 28; i++) {
    if (buf[offset + i] !== 0) {
      throw new RangeError(`${label} has non-zero padding at byte ${i}`);
    }
  }
  const view = new DataView(buf.buffer, buf.byteOffset + offset + 28, 4);
  return view.getUint32(0, false);
}

function assertZeroWord(buf: Uint8Array, wordIndex: number, label: string): void {
  const offset = wordIndex * WORD_BYTES;
  for (let i = 0; i < WORD_BYTES; i++) {
    if (buf[offset + i] !== 0) {
      throw new RangeError(`${label} word must be zero`);
    }
  }
}

function writePositiveInt192Word(buf: Uint8Array, wordIndex: number, value: bigint, label: string): void {
  if (value <= 0n) {
    throw new RangeError(`${label} must be positive, got ${value}`);
  }
  if (value > MAX_INT192 || value > MAX_I128) {
    throw new RangeError(`${label} exceeds supported range: ${value}`);
  }
  const offset = wordIndex * WORD_BYTES;
  let remaining = value;
  for (let i = WORD_BYTES - 1; i >= 8; i--) {
    buf[offset + i] = Number(remaining & 0xffn);
    remaining >>= 8n;
  }
}

function readPositiveInt192Word(buf: Uint8Array, wordIndex: number, label: string): bigint {
  const offset = wordIndex * WORD_BYTES;
  const signByte = buf[offset]!;
  // Positive int192 sign-extended into 32 bytes has leading 8 bytes = 0x00 and bit 191 = 0.
  if (signByte === 0xff) {
    throw new RangeError(`${label} must be positive (negative int192)`);
  }
  for (let i = 0; i < 8; i++) {
    if (buf[offset + i] !== 0) {
      throw new RangeError(`${label} has invalid int192 sign-extension padding`);
    }
  }
  if ((buf[offset + 8]! & 0x80) !== 0) {
    throw new RangeError(`${label} overflows signed int192`);
  }
  let value = 0n;
  for (let i = 8; i < WORD_BYTES; i++) {
    value = (value << 8n) | BigInt(buf[offset + i]!);
  }
  if (value <= 0n) {
    throw new RangeError(`${label} must be positive, got ${value}`);
  }
  return value;
}

function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function bytesToHex(bytes: Uint8Array): string {
  let hex = "";
  for (const b of bytes) {
    hex += b.toString(16).padStart(2, "0");
  }
  return hex;
}

export function encodeReport(f: ReportFields): Uint8Array {
  const feedId = parseFeedId(f.feedId);
  if (f.price <= 0n || f.bid <= 0n || f.ask <= 0n) {
    throw new RangeError("Report prices (price, bid, ask) must all be positive");
  }
  if (f.bid > f.ask) {
    throw new RangeError(`Report bid (${f.bid}) cannot exceed ask (${f.ask})`);
  }

  const out = new Uint8Array(REPORT_BODY_BYTES);
  out.set(hexToBytes(feedId), 0);
  writeU32Word(out, 1, f.validFrom, "validFrom");
  writeU32Word(out, 2, f.observations, "observations");
  // Words 3 (nativeFee) and 4 (linkFee) remain zero.
  writeU32Word(out, 5, f.expiresAt, "expiresAt");
  writePositiveInt192Word(out, 6, f.price, "price");
  writePositiveInt192Word(out, 7, f.bid, "bid");
  writePositiveInt192Word(out, 8, f.ask, "ask");
  return out;
}

export function decodeReport(body: Uint8Array): ReportFields {
  if (body.length !== REPORT_BODY_BYTES) {
    throw new RangeError(`Report body must be ${REPORT_BODY_BYTES} bytes, got ${body.length}`);
  }
  const feedId = parseFeedId(bytesToHex(body.subarray(0, WORD_BYTES)));
  const validFrom = parseUnixSeconds(readU32Word(body, 1, "validFrom"));
  const observations = parseUnixSeconds(readU32Word(body, 2, "observations"));
  assertZeroWord(body, 3, "nativeFee");
  assertZeroWord(body, 4, "linkFee");
  const expiresAt = parseUnixSeconds(readU32Word(body, 5, "expiresAt"));
  const price = parsePrice18(readPositiveInt192Word(body, 6, "price"));
  const bid = parsePrice18(readPositiveInt192Word(body, 7, "bid"));
  const ask = parsePrice18(readPositiveInt192Word(body, 8, "ask"));
  if (bid > ask) {
    throw new RangeError(`Decoded report bid (${bid}) exceeds ask (${ask})`);
  }
  return { feedId, validFrom, observations, expiresAt, price, bid, ask };
}

export function signReport(body: Uint8Array, secret: Uint8Array): Uint8Array {
  if (body.length !== REPORT_BODY_BYTES) {
    throw new RangeError(`Report body must be ${REPORT_BODY_BYTES} bytes, got ${body.length}`);
  }
  if (secret.length !== 32) {
    throw new RangeError(`Ed25519 secret seed must be 32 bytes, got ${secret.length}`);
  }
  const kp = Keypair.fromRawEd25519Seed(Buffer.from(secret));
  const sig = kp.sign(Buffer.from(body));
  const signed = new Uint8Array(SIGNED_REPORT_BYTES);
  signed.set(body, 0);
  signed.set(sig, REPORT_BODY_BYTES);
  return signed;
}

export function reportAt(tick: PriceTick, ledgerCloseTime: UnixSeconds): ReportFields {
  const obs = parseUnixSeconds(ledgerCloseTime);
  const expiresAt = parseUnixSeconds(obs + DEFAULT_REPORT_EXPIRY_SECONDS);
  return {
    feedId: tick.feedId,
    validFrom: obs,
    observations: obs,
    expiresAt,
    price: tick.price,
    bid: tick.bid,
    ask: tick.ask,
  };
}
