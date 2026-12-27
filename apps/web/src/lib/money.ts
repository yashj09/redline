const separated = (digits: string): string => digits.replace(/\B(?=(\d{3})+(?!\d))/g, ",");

export const usd = (amount: number): string => `$${separated(Math.abs(amount).toFixed(2))}`;

/** Whole dollars lose their cents: "$10", but "$10.50". */
export const shortUsd = (amount: number): string =>
  Number.isInteger(Math.round(amount * 100) / 100) ? `$${separated(String(Math.round(Math.abs(amount))))}` : usd(amount);

export const signedUsd = (amount: number): string => {
  const cents = Math.round(amount * 100);
  if (cents === 0) return "$0.00";
  return `${cents < 0 ? "\u2212" : "+"}${usd(amount)}`;
};

export const xlm = (stroops: bigint): string =>
  `${(Number(stroops) / 1e7).toLocaleString("en-US", { maximumFractionDigits: 0 })} XLM`;

export const xlmPrice = (price: number): string => `$${price.toFixed(5)}`;

/** The same with a sign, for a gap or a spread. */
export const signedBps = (bps: number): string => {
  const shown = Math.abs(bps) < 10 && !Number.isInteger(bps) ? Math.abs(bps).toFixed(1) : String(Math.round(Math.abs(bps)));
  return `${Number(shown) === 0 ? "" : bps < 0 ? "\u2212" : "+"}${shown} bps`;
};

export const signedPercent = (share: number): string => {
  const shown = Math.abs(share * 100).toFixed(2);
  return `${Number(shown) === 0 ? "" : share < 0 ? "\u2212" : "+"}${shown}%`;
};
