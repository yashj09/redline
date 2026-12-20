import { parsePrice18, type Price18 } from "../domain.js";

export const PRICE_DECIMALS = 18;
export const PRICE_SCALE = 10n ** 18n;
const BPS_DENOM = 10_000n;

export function decimalToPrice18(raw: string | number): Price18 {
  const str = typeof raw === "number" ? raw.toFixed(18) : raw.trim();
  if (!/^\d+(?:\.\d+)?$/.test(str)) {
    throw new TypeError(`Invalid positive decimal price: "${raw}"`);
  }
  const [wholePart = "0", fracPart = ""] = str.split(".");
  const paddedFrac = fracPart.slice(0, PRICE_DECIMALS).padEnd(PRICE_DECIMALS, "0");
  const scaled = BigInt(wholePart) * PRICE_SCALE + BigInt(paddedFrac);
  return parsePrice18(scaled);
}

export function price18ToDecimal(price: Price18, fractionDigits = 6): string {
  const whole = price / PRICE_SCALE;
  const frac = (price % PRICE_SCALE).toString().padStart(PRICE_DECIMALS, "0");
  if (fractionDigits <= 0) return whole.toString();
  return `${whole}.${frac.slice(0, Math.min(fractionDigits, PRICE_DECIMALS))}`;
}

export function applyHalfSpread(
  mid: Price18,
  halfSpreadBps = 5n,
): { price: Price18; bid: Price18; ask: Price18 } {
  const rawBid = (mid * (BPS_DENOM - halfSpreadBps)) / BPS_DENOM;
  const rawAsk = (mid * (BPS_DENOM + halfSpreadBps)) / BPS_DENOM;
  const bid = parsePrice18(rawBid > 0n ? rawBid : 1n);
  const ask = parsePrice18(rawAsk >= bid ? rawAsk : bid);
  return { price: mid, bid, ask };
}

export function scalePrice18(base: Price18, multiplier: number): Price18 {
  if (!Number.isFinite(multiplier) || multiplier <= 0) {
    throw new RangeError(`Price multiplier must be finite and positive, got ${multiplier}`);
  }
  const scaledBps = BigInt(Math.max(1, Math.round(multiplier * 1_000_000)));
  const scaled = (base * scaledBps) / 1_000_000n;
  return parsePrice18(scaled > 0n ? scaled : 1n);
}
