import { describe, expect, it } from "vitest";
import { Keypair } from "@stellar/stellar-sdk";
import {
  parseAccountId,
  parseBps,
  parseContractId,
  parseFeedId,
  parseLedgerSeq,
  parseStrategyId,
  parseTokenAmount,
  parseUnixSeconds,
  type Mandate,
  type PriceTick,
  type Venue,
} from "../domain.js";
import { decimalToPrice18 } from "../prices/decimal.js";
import {
  computeEquity,
  createVenueAdapter,
  decodeZenexPosition,
  SimulatedVenueAdapter,
  ZENEX_DEFAULT_EXEC_FEE,
} from "./index.js";

const MARKET = parseContractId("CAJ3A5JMM223OKDKEHWCKX43JHNPEMMWW5UHYIKZOW4SYEPWP5LKH5XP");
const MANDATE_ID = parseContractId("CCVHJS4CY7GR76WGSJRPBFWVKF4IQ33ANHR7CDBT5D4JBMANDZQA64GW");
const TOKEN = parseContractId("CAQCFVLOBK5GIULPNZRGATJJMIZL5BSP7X5YJVMGCPTUEPFM4AVSRCJU");
const ROUTER = parseContractId("CCJYFUSI33Q3YTVOL3P6LO4SWEXKG55VEDTMPTNFWHFMBFY4WYBC4DXY");
const FEED = parseFeedId("000358cb12b1f5bbeca8b5b4666025a40b15520af1f82516ee2fb9a335055e9a");
const VENUE: Extract<Venue, { kind: "perp" }> = {
  kind: "perp",
  market: MARKET,
  feedId: FEED,
  symbol: "XLM-USD",
};

function makeMandate(): Mandate {
  return {
    id: MANDATE_ID,
    owner: parseAccountId(Keypair.random().publicKey()),
    agent: parseAccountId(Keypair.random().publicKey()),
    token: TOKEN,
    router: ROUTER,
    strategy: parseStrategyId("trend-follower"),
    mode: "Normal",
    lifecycle: "Active",
    lastHeartbeatLedger: parseLedgerSeq(100),
    limits: {
      venues: [VENUE],
      maxOrderNotional: parseTokenAmount(200_000_000n),
      maxPositionNotional: parseTokenAmount(400_000_000n),
      maxLeverageBps: parseBps(50_000),
      expiresAtLedger: parseLedgerSeq(50_000),
      heartbeatLedgers: 60,
      unwindBounty: parseTokenAmount(1_000_000n),
      loss: {
        maxDailyLoss: parseTokenAmount(50_000_000n),
        maxDrawdownBps: parseBps(1_000),
      },
    },
  };
}

function tickAt(priceStr: string, bidStr: string, askStr: string, sec: number): PriceTick {
  return {
    feedId: FEED,
    price: decimalToPrice18(priceStr),
    bid: decimalToPrice18(bidStr),
    ask: decimalToPrice18(askStr),
    observedAt: parseUnixSeconds(sec),
    source: "replay",
  };
}

describe("simulated venue adapter", () => {
  it("fills long at ask, enforces 30s lock, charges 0.01 USDC exec fee, and settles PnL at bid", async () => {
    const mandate = makeMandate();
    const adapter = createVenueAdapter("simulated", {
      venue: VENUE,
      simulated: { initialBalance: parseTokenAmount(200_000_000n) },
    }) as SimulatedVenueAdapter;

    const t0 = tickAt("0.1000", "0.0999", "0.1001", 1000);
    const openOutcome = await adapter.execute(
      mandate,
      {
        kind: "open",
        market: MARKET,
        side: "long",
        notional: parseTokenAmount(100_000_000n), // 10 USDC
        margin: parseTokenAmount(30_000_000n), // 3 USDC
      },
      t0,
    );
    expect(openOutcome).toEqual({ kind: "simulated", fillPrice: t0.ask });
    expect(adapter.idleBalance).toBe(200_000_000n - 30_000_000n - ZENEX_DEFAULT_EXEC_FEE);

    const pos = await adapter.positions(MANDATE_ID);
    expect(pos.length).toBe(1);
    expect(pos[0]!.unlocksAt).toBe(1030);

    // Locked at t=1025
    const tLocked = tickAt("0.1100", "0.1099", "0.1101", 1025);
    await expect(
      adapter.execute(mandate, { kind: "reduce", market: MARKET, side: "long", notional: "all" }, tLocked),
    ).rejects.toThrow(/NotionalLocked/);

    // Equity reflects unrealized profit before closing
    const eqBeforeClose = computeEquity(adapter.idleBalance, pos, tLocked);
    expect(eqBeforeClose > 200_000_000n).toBe(true);

    // Unlocked at t=1031 (+10% gain from 0.1001 -> ~0.11011)
    const tExit = tickAt("0.1102", "0.11011", "0.1103", 1031);
    const closeOutcome = await adapter.execute(
      mandate,
      { kind: "reduce", market: MARKET, side: "long", notional: "all" },
      tExit,
    );
    expect(closeOutcome).toEqual({ kind: "simulated", fillPrice: tExit.bid });
    expect(await adapter.positions(MANDATE_ID)).toEqual([]);
    // Returned ~1 USDC profit minus 0.02 USDC total exec fees
    expect(adapter.idleBalance > 209_000_000n).toBe(true);
  });

  it("enforces agent mode tightening and mode table", async () => {
    const mandate = makeMandate();
    const adapter = new SimulatedVenueAdapter({ venue: VENUE });
    const t0 = tickAt("0.1000", "0.0999", "0.1001", 1000);

    await adapter.execute(mandate, { kind: "set-mode", to: "ReduceOnly" }, t0);
    expect(adapter.mode).toBe("ReduceOnly");

    await expect(
      adapter.execute(mandate, { kind: "set-mode", to: "Normal" }, t0),
    ).rejects.toThrow(/set_mode/);

    await expect(
      adapter.execute(
        mandate,
        {
          kind: "open",
          market: MARKET,
          side: "long",
          notional: parseTokenAmount(100_000_000n),
          margin: parseTokenAmount(30_000_000n),
        },
        t0,
      ),
    ).rejects.toThrow(/forbids open/);
  });

  it("decodes raw Zenex position using 7-decimal notional and tokens", () => {
    const decoded = decodeZenexPosition(VENUE, "long", {
      borrowing_idx: 0n,
      decrease_orders: [],
      funding_idx: 0n,
      locked_notional: 100_000_000n,
      margin: 30_000_000n,
      notional: 100_000_000n,
      priced_at: 1000n,
      tokens: 399_920_015n,
      unlocks_at: 1030n,
    });
    expect(decoded).not.toBeNull();
    expect(decoded!.notional).toBe(100_000_000n);
    expect(decoded!.margin).toBe(30_000_000n);
    expect(decoded!.unlocksAt).toBe(1030);
    // ~0.25005 * 10^18
    expect(decoded!.entryPrice).toBeGreaterThan(250_049_000_000_000_000n);
    expect(decoded!.entryPrice).toBeLessThan(250_051_000_000_000_000n);
  });
});
