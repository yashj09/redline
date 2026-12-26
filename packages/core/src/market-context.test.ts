import { nativeToScVal } from "@stellar/stellar-sdk";
import { expect, it, vi } from "vitest";
import { Clock } from "./clock.js";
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

it("fetches only the market context dimensions declared by needs", async () => {
  const data = {
    accrued_at: 100n, funding_rate: 123n, funding_min: 1n, borrow_rate: 2n,
    increased_borrow_rate: 3n, tokens: { long: 4n, short: 5n }, notional: { long: 6n, short: 7n },
  };
  const fetchFn = vi.fn(async (url: RequestInfo | URL) =>
    Response.json(String(url).includes("order_book")
      ? { bids: [{ price: "0.11" }], asks: [{ price: "0.12" }] }
      : { result: { results: [{ xdr: nativeToScVal(data).toXDR("base64") }] } }),
  );

  const noneSource = MARKET_CONTEXT_SOURCES.paper({
    market: MAINNET_MARKET,
    needs: { spot: false, perp: false },
    fetchFn,
  });
  expect(await noneSource.latest(tick)).toEqual({ spot: null, perp: null });
  expect(fetchFn).not.toHaveBeenCalled();

  const spotOnly = MARKET_CONTEXT_SOURCES.paper({
    market: MAINNET_MARKET,
    needs: { spot: true, perp: false },
    fetchFn,
  });
  const spotCtx = await spotOnly.latest(tick);
  expect(spotCtx.spot?.venue).toBe("sdex");
  expect(spotCtx.perp).toBeNull();
  expect(fetchFn).toHaveBeenCalledTimes(1);
  expect(String(fetchFn.mock.calls[0]![0])).toContain("order_book");

  fetchFn.mockClear();
  const perpOnly = MARKET_CONTEXT_SOURCES.shadow({
    market: MAINNET_MARKET,
    needs: { spot: false, perp: true },
    fetchFn,
  });
  const perpCtx = await perpOnly.latest(tick);
  expect(perpCtx.spot).toBeNull();
  expect(perpCtx.perp?.network).toBe("mainnet");
  expect(fetchFn).toHaveBeenCalledTimes(2);
  for (const [url] of fetchFn.mock.calls) {
    expect(String(url)).not.toContain("order_book");
  }
});

it("reads the network in real time on a fast Clock, and lets a sample age once a read fails", async () => {
  let nowMs = 1_797_753_600_000;
  const clock = new Clock(10, { nowMs: () => nowMs, every: () => () => {} });
  let offline = false;
  const fetchFn = vi.fn(async () => {
    if (offline) throw new Error("offline");
    return Response.json({ bids: [{ price: "0.11" }], asks: [{ price: "0.12" }] });
  });
  const source = MARKET_CONTEXT_SOURCES.paper({
    market: MAINNET_MARKET, needs: { spot: true, perp: false }, fetchFn, clock,
  });
  const ageAfter = async (realMs: number) => {
    nowMs += realMs;
    return clock.now() - (await source.latest(tick)).spot!.observedAt;
  };

  expect(await ageAfter(0)).toBe(0);
  expect(await ageAfter(4_900)).toBe(0);
  expect(fetchFn).toHaveBeenCalledTimes(1);
  offline = true;
  expect(await ageAfter(100)).toBe(50);
  expect(await ageAfter(1_000)).toBe(60);
  expect(fetchFn).toHaveBeenCalledTimes(2);
});
