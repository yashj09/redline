import { expect, it } from "vitest";
import { parseRate18, parseTokenAmount, parseUnixSeconds, type PerpMarketSnapshot } from "../domain.js";
import { MAINNET_MARKET } from "../mainnet.js";
import { carryPerSecond, createBasisStrategy, createBreakoutStrategy, createCarryStrategy, fundingPerSecond } from "./index.js";
import { MARKET, LIMITS, VENUE, obs } from "./fixtures.test-utils.js";

const now = parseUnixSeconds(1797941113);
const perp: PerpMarketSnapshot = {
  market: MAINNET_MARKET, network: "mainnet", observedAt: now, accruedAt: now,
  fundingRate: parseRate18(6373921868n), fundingMin: parseRate18(317097920n),
  notional: { long: parseTokenAmount(63375535660n), short: parseTokenAmount(28704062865n) },
  tokens: { long: 558581385107n, short: 227914160646n },
  borrowRate: parseRate18(15854895992n), increasedBorrowRate: parseRate18(15854895992n),
};
const pos = {
  venue: VENUE, side: "long" as const, entryPrice: obs("1", now).tick.price,
  margin: parseTokenAmount(30_000_000n), notional: parseTokenAmount(100_000_000n), unlocksAt: now,
};

it("receives scaled short funding on the Dec 22 mainnet snapshot, holding if a fill makes borrowing uncertain", () => {
  const strategy = createCarryStrategy({ market: MAINNET_MARKET });
  const current = { ...obs("0.11", now), perp };
  const result = strategy.decide(null, current, LIMITS);
  expect(result.intent).toMatchObject({ kind: "open", side: "short" });
  expect(result.rationale).toContain("borrow=0");
  expect(fundingPerSecond(perp, "short")).toBe(6373921868n * 63375535660n / 28704062865n);
  expect(fundingPerSecond({ ...perp, fundingRate: parseRate18(-1) }, "short")).toBe(-317097920n);
  const tie = { ...perp, tokens: { long: 100_000_001n, short: 1n } };
  expect(strategy.decide(null, { ...obs("1", now), perp: tie }, LIMITS).rationale).toContain("borrowing unknown");
  expect(strategy.decide(null, obs("1", now), LIMITS).rationale).toContain("missing");
  expect(strategy.decide(null, { ...obs("1", now + 31), perp }, LIMITS).rationale).toContain("stale");
});

it("fades rich and cheap marks and ignores stale or absent spot", () => {
  const strategy = createBasisStrategy({ market: MARKET });
  const spot = { venue: "sdex" as const, bid: pos.entryPrice, ask: pos.entryPrice, observedAt: now };
  const decide = (price: string, at = now) => strategy.decide(null, { ...obs(price, at), spot }, LIMITS);
  expect(decide("1.005").intent).toMatchObject({ kind: "open", side: "short" });
  expect(decide("0.995").intent).toMatchObject({ kind: "open", side: "long" });
  expect(decide("1.001").intent.kind).toBe("hold");
  expect(decide("1.005", parseUnixSeconds(now + 31)).rationale).toContain("stale");
  expect(strategy.decide(null, obs("1", now), LIMITS).rationale).toContain("missing");
  expect(strategy.decide(null, { ...obs("1.01", now, [pos]), spot }, LIMITS).rationale).toContain("locked");
  expect(strategy.decide(null, { ...obs("1.01", now + 1, [pos]), spot }, LIMITS).rationale).toContain("reversed");
});

it("requires a volatility expansion, honors short permission and respects locked exits", () => {
  const strat = createBreakoutStrategy({ market: MARKET, allowShort: false });
  const history = Array.from({ length: 20 }, (_, i) => obs(String(1 + i / 10000), now - 20 + i).tick);
  const state = { history, extreme: null };
  expect(strat.decide(state, obs("1.002", now), LIMITS).rationale).toContain("no volatility");
  expect(strat.decide(state, obs("0.95", now), LIMITS).rationale).toContain("disabled");
  expect(strat.decide(state, obs("1.05", now), LIMITS).intent).toMatchObject({ kind: "open", side: "long" });
  expect(strat.decide(state, obs("0.95", now, [pos]), LIMITS).rationale).toContain("locked");
  expect(strat.decide(state, obs("0.95", now + 1, [pos]), LIMITS).rationale).toContain("trailing stop");
  expect(strat.decide(state, obs("1", now + 1, [pos], "ReduceOnly"), LIMITS).intent.kind).toBe("reduce");
});

it("distinguishes unknown borrowing from zero and respects locks when the payer flips", () => {
  const rates = carryPerSecond(perp, { long: 1n, short: 1n });
  expect(rates.long).toEqual({ funding: -6373921868n, borrow: null, net: null });
  expect(rates.short.borrow).toBe(0n);
  expect(rates.short.net).toBe(rates.short.funding);
  const strategy = createCarryStrategy({ market: MARKET });
  const flipped = { ...perp, market: MARKET };
  expect(strategy.decide(null, { ...obs("1", now, [pos]), perp: flipped }, LIMITS).rationale).toContain("locked");
  const exit = strategy.decide(null, { ...obs("1", now + 1, [pos]), perp: flipped }, LIMITS);
  expect(exit.intent).toMatchObject({ kind: "reduce", side: "long" });
  expect(exit.rationale).toContain("flipped");
});

it("closes a paid position once its side starts paying borrowing, but never opens into it", () => {
  const strategy = createCarryStrategy({ market: MARKET });
  const short = { ...pos, side: "short" as const };
  const crowded = { ...perp, market: MARKET, tokens: { long: perp.tokens.short, short: perp.tokens.long } };
  const decide = (at: number, positions: (typeof short)[]) =>
    strategy.decide(null, { ...obs("1", at, positions), perp: crowded }, LIMITS);
  expect(decide(now, []).intent.kind).toBe("hold");
  expect(decide(now, [short]).rationale).toContain("locked");
  const exit = decide(now + 1, [short]);
  expect(exit.intent).toMatchObject({ kind: "reduce", side: "short", notional: "all" });
  expect(exit.rationale).toContain("borrowing");
});
