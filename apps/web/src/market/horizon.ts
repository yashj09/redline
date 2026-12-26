import type { Candle } from "./candles";

const HORIZON = "https://horizon.stellar.org";
const USDC = "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN";
const RPC = "https://soroban-testnet.stellar.org";
const TIMEOUT_MS = 8_000;
/** Minutes with a trade in them, which is the most Horizon gives at once. A little over three hours. */
const MINUTES = 200;
/** Further back, for trying a strategy on. With the newest page that is most of a day. */
const EARLIER_PAGES = 4;

const PAST_TRADES =
  `${HORIZON}/trade_aggregations?base_asset_type=native&counter_asset_type=credit_alphanum4&counter_asset_code=USDC` +
  `&counter_asset_issuer=${USDC}&resolution=60000&limit=${MINUTES}&order=desc`;
const ORDER_BOOK =
  `${HORIZON}/order_book?selling_asset_type=native&buying_asset_type=credit_alphanum4&buying_asset_code=USDC` +
  `&buying_asset_issuer=${USDC}&limit=1`;

async function read(url: string, init?: RequestInit): Promise<unknown> {
  const response = await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

type Row = Partial<Record<"timestamp" | "open" | "high" | "low" | "close", string>>;

/** Newest first, as Horizon sends them, to oldest first. A row that is not a price is left out. */
export function parseCandles(reply: unknown): readonly Candle[] {
  const rows = (reply as { _embedded?: { records?: readonly Row[] } } | null)?._embedded?.records ?? [];
  return rows
    .map(({ timestamp, open, high, low, close }) => ({
      at: Number(timestamp) / 1_000,
      open: Number(open),
      high: Number(high),
      low: Number(low),
      close: Number(close),
      scripted: false,
    }))
    .filter(({ at, open, high, low, close }) => [at, open, high, low, close].every((value) => value > 0 && Number.isFinite(value)))
    .sort((a, b) => a.at - b.at);
}

/** Real XLM trades against USDC on the Stellar mainnet. Read only, no key. */
export async function fetchPastTrades(): Promise<readonly Candle[]> {
  const candles = parseCandles(await read(PAST_TRADES));
  if (candles.length === 0) throw new Error("Horizon sent no trades");
  return candles;
}

/** The hours before that, read side by side. A page that does not come leaves the ones after it whole. */
export async function fetchEarlierTrades(before: number): Promise<readonly Candle[]> {
  const page = async (nth: number) => {
    const end = (before - nth * MINUTES * 60) * 1_000;
    return parseCandles(await read(`${PAST_TRADES}&start_time=${end - MINUTES * 60_000}&end_time=${end}`));
  };
  const pages = await Promise.allSettled(Array.from({ length: EARLIER_PAGES }, (_, nth) => page(nth)));
  const missing = pages.findIndex(({ status }) => status === "rejected");
  return (missing < 0 ? pages : pages.slice(0, missing))
    .flatMap((result) => (result.status === "fulfilled" ? [result.value] : []))
    .reverse()
    .flat();
}

/** The middle of the real order book. */
export async function fetchSpot(): Promise<number> {
  const { bids, asks } = (await read(ORDER_BOOK)) as Partial<Record<"bids" | "asks", readonly { price: string }[]>>;
  const middle = (Number(bids?.[0]?.price) + Number(asks?.[0]?.price)) / 2;
  if (!(middle > 0)) throw new Error("The order book is empty");
  return middle;
}

export async function fetchTestnetLedger(): Promise<number> {
  const { result } = (await read(RPC, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getLatestLedger" }),
  })) as { result?: { sequence?: number } };
  if (!result?.sequence) throw new Error("Testnet sent no ledger");
  return result.sequence;
}
