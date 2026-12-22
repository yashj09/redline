import { nativeToScVal } from "@stellar/stellar-sdk";
import { expect, it, vi } from "vitest";
import { parseFeedId, parseUnixSeconds } from "./domain.js";
import { MAINNET_MARKET } from "./mainnet.js";
import { MARKET_CONTEXT_SOURCES } from "./market-context.js";
import { parseCoinbaseSpot } from "./prices/live.js";

const feed = parseFeedId("000358cb12b1f5bbeca8b5b4666025a40b15520af1f82516ee2fb9a335055e9a");
const tick = parseCoinbaseSpot({ data: { amount: "0.118" } }, feed, parseUnixSeconds(1797753600));

it("keeps the actual quote timestamp across the missing replay minute without looking ahead", async () => {
  const source = MARKET_CONTEXT_SOURCES.replay({ market: MAINNET_MARKET });
  const ctx = await source.latest(tick);
  expect(ctx.spot?.observedAt).toBe(tick.observedAt - 60);
  expect(ctx.perp?.synthetic).toBe(true);
  expect(await source.latest({ ...tick, observedAt: parseUnixSeconds(1) })).toEqual({ spot: null, perp: null });
});

it.each(["paper", "live", "shadow"] as const)("preserves last successful %s samples after a failed refresh", async mode => {
  const data = {
    accrued_at: 100n, funding_rate: 123n, funding_min: 1n, borrow_rate: 2n,
    increased_borrow_rate: 3n, tokens: { long: 4n, short: 5n }, notional: { long: 6n, short: 7n },
  };
  let offline = true;
  const fetchFn = vi.fn(async (url: RequestInfo | URL) => {
    if (offline) throw new Error("offline");
    return Response.json(String(url).includes("order_book")
      ? { bids: [{ price: "0.11" }], asks: [{ price: "0.12" }] }
      : { result: { results: [{ xdr: nativeToScVal(data).toXDR("base64") }] } });
  });
  const source = MARKET_CONTEXT_SOURCES[mode]({ market: MAINNET_MARKET, fetchFn });
  expect(await source.latest(tick)).toEqual({ spot: null, perp: null });
  offline = false;
  const good = await source.latest(tick);
  expect(good.spot?.venue).toBe("sdex");
  expect(good.perp?.fundingRate).toBe(123n);
  expect(good.perp?.network).toBe(mode === "shadow" ? "mainnet" : "testnet");
  offline = true;
  const cached = await source.latest(tick);
  expect(cached.spot).toBe(good.spot);
  expect(cached.perp).toBe(good.perp);
});
