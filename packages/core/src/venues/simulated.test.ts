import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import {
  parseAccountId, parseBps, parseContractId, parseFeedId, parseLedgerSeq, parseStrategyId,
  parseTokenAmount, parseUnixSeconds, type Mandate, type Mode, type Venue,
} from "../domain.js";
import { BLEND_V2_1_POOL, BLEND_V2_POOL } from "../blend.js";
import { parseCoinbaseSpot } from "../prices/live.js";
import { MANDATE_ERROR_NAMES, SimulationError } from "../stellar.js";
import { SimulatedVenueAdapter } from "./simulated.js";

const MARKET = parseContractId("CAJ3A5JMM223OKDKEHWCKX43JHNPEMMWW5UHYIKZOW4SYEPWP5LKH5XP");
const FEED = parseFeedId("000358cb12b1f5bbeca8b5b4666025a40b15520af1f82516ee2fb9a335055e9a");
const PARTY = parseAccountId("GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF");
const VENUE: Extract<Venue, { kind: "perp" }> = { kind: "perp", market: MARKET, feedId: FEED, symbol: "XLM-USD" };
const TICK = parseCoinbaseSpot({ data: { amount: "0.12" } }, FEED, parseUnixSeconds(1_798_000_000));
const usdc = (amount: number) => parseTokenAmount(BigInt(amount * 1e7));

const MANDATE: Mandate = {
  id: parseContractId("CCVHJS4CY7GR76WGSJRPBFWVKF4IQ33ANHR7CDBT5D4JBMANDZQA64GW"),
  owner: PARTY,
  agent: PARTY,
  token: parseContractId("CAQCFVLOBK5GIULPNZRGATJJMIZL5BSP7X5YJVMGCPTUEPFM4AVSRCJU"),
  router: parseContractId("CCJYFUSI33Q3YTVOL3P6LO4SWEXKG55VEDTMPTNFWHFMBFY4WYBC4DXY"),
  strategy: parseStrategyId("trend-follower"),
  mode: "Normal",
  lifecycle: "Active",
  lastHeartbeatLedger: parseLedgerSeq(100),
  limits: {
    venues: [VENUE],
    maxOrderNotional: usdc(20),
    maxPositionNotional: usdc(20),
    maxLeverageBps: parseBps(50_000),
    expiresAtLedger: parseLedgerSeq(1_000),
    heartbeatLedgers: 12,
    unwindBounty: usdc(0.1),
    loss: { maxDailyLoss: usdc(0.5), maxDrawdownBps: parseBps(250) },
  },
};

interface Attempt {
  readonly killed: boolean;
  readonly mode: Mode;
  readonly ledger: number;
  readonly market: Mandate["id"];
  readonly notional: number;
  readonly margin: number;
  readonly fundFrom: Mandate["id"];
  readonly supplied: number;
}

/** Holds a 10 USDC long and 1 USDC of cash, then tries one more open. */
async function attemptOpen(attempt: Attempt) {
  let ledger = 100;
  const adapter = new SimulatedVenueAdapter({
    venue: VENUE,
    initialBalance: usdc(4.01 + attempt.supplied),
    currentLedger: () => ledger,
  });
  const open = { kind: "open", market: MARKET, side: "long", notional: usdc(10), margin: usdc(3) } as const;
  await adapter.execute(MANDATE, open, TICK);
  await adapter.execute(MANDATE, { kind: "supply-idle", pool: BLEND_V2_POOL, amount: usdc(attempt.supplied) }, TICK);
  adapter.setOwnerMode(attempt.mode);
  if (attempt.killed) adapter.kill();
  ledger = attempt.ledger;
  const before = { cash: adapter.idleBalance, supplied: adapter.idleSupplies, held: await adapter.positions(MANDATE.id) };

  const { market, fundFrom } = attempt;
  const failure = await adapter
    .execute(
      MANDATE,
      { ...open, market, fundFrom, notional: usdc(attempt.notional), margin: usdc(attempt.margin) },
      TICK,
    )
    .then(() => null, (err: unknown) => err);
  if (!failure) return null;
  expect({ cash: adapter.idleBalance, supplied: adapter.idleSupplies, held: await adapter.positions(MANDATE.id) })
    .toEqual(before);
  expect(failure).toBeInstanceOf(SimulationError);
  return (failure as SimulationError).contractErrorCode;
}

it("refuses an open with the contract's codes in the contract's order", async () => {
  const contract = readFileSync(new URL("../../../../contracts/mandate/src/lib.rs", import.meta.url), "utf8");
  const body = contract.slice(contract.indexOf("fn execute_open("), contract.indexOf("pub struct MandateContract;"));
  const names = [...body.matchAll(/MandateError::(\w+)/g)].map((match) => match[1]!);
  const contractOrder = names.filter((name, i) => name !== names[i - 1]);

  // Everything is wrong at first. Each step puts one more thing right.
  let attempt: Attempt = {
    killed: true, mode: "ReduceOnly", ledger: 1_000, market: MANDATE.id,
    notional: 0, margin: 0, fundFrom: BLEND_V2_1_POOL, supplied: 1,
  };
  const refusals: string[] = [];
  for (const fix of [
    {}, { killed: false }, { mode: "Normal" }, { ledger: 999 }, { market: MARKET },
    { notional: 20.0000001 }, { notional: 20 }, { margin: 3.9 }, { margin: 4 },
    { fundFrom: BLEND_V2_POOL }, { supplied: 10 },
  ] satisfies Partial<Attempt>[]) {
    attempt = { ...attempt, ...fix };
    const code = await attemptOpen(attempt);
    const name = MANDATE_ERROR_NAMES[code!]!;
    expect(contract).toContain(`    ${name} = ${code},`);
    if (name !== refusals.at(-1)) refusals.push(name);
  }
  expect(refusals).toEqual(contractOrder);
  expect(contractOrder).toHaveLength(10);

  expect(await attemptOpen({ ...attempt, notional: 10.0000001 })).toBe(9);
  expect(await attemptOpen({ ...attempt, notional: 10 })).toBeNull();
});
