import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Clock } from "@redline/core";
import { afterEach, describe, expect, it } from "vitest";
import { AgentEngine } from "./engine.js";
import { makeRepoRoot, startPractice, type Practice } from "./practice.test-utils.js";

const EXEC_FEE = 100_000n; // 0.01 USDC per order

let practice: Practice | null = null;

async function open(speed?: number): Promise<Practice> {
  practice = await startPractice(speed);
  return practice;
}

afterEach(async () => {
  await practice?.stop();
  practice = null;
});

const start = (p: Practice) => p.post("/api/demo/start");
const crash = (p: Practice) => p.post("/api/scenario", { name: "crash" });
async function kill(p: Practice): Promise<void> {
  const { mandateId } = p.row();
  await p.post("/api/agent/heartbeat", { sending: false, mandateId });
  await p.post("/api/agent/stop", { mandateId });
}
const unwind = (p: Practice) => p.post("/api/unwind/stranger", { mandateId: p.row().mandateId });

/** Real seconds until the row passes, checked every tenth of a second. */
async function secondsUntil(p: Practice, done: (row: ReturnType<Practice["row"]>) => boolean, patience = 20): Promise<number> {
  for (let tenths = 0; tenths <= patience * 10; tenths += 1) {
    if (done(p.row())) return tenths / 10;
    await p.time.advance(100);
  }
  throw new Error(`Still waiting after ${patience} s: ${p.row().mode}, ${p.row().unwindable}`);
}

/** Every trade this Mandate made, with its time on the Agent's clock. */
const trades = (p: Practice, mandateId: string) =>
  p.events.flatMap((ev) => {
    if (ev.event !== "decision" || ev.data.mandate !== mandateId || ev.data.outcome.kind !== "simulated") return [];
    const { kind } = ev.data.intent;
    return kind === "open" || kind === "reduce" ? [{ kind, at: ev.data.at }] : [];
  });

describe("paper demo at 10x", () => {
  it("opens the 10 USDC long within 2 seconds, then keeps selling and buying without hitting its brake", async () => {
    const p = await open();
    const started = await start(p);
    expect(started.status).toBe(200);
    expect(started.body.mandateId).toBe(p.row().mandateId);

    expect(await secondsUntil(p, (row) => row.position !== null)).toBeLessThanOrEqual(2);
    const opened = p.row();
    expect(opened).toMatchObject({
      mode: "Normal",
      agentRunning: true,
      position: { side: "long", notional: 100_000_000n, margin: 30_000_000n },
      limits: {
        maxOrderNotional: 200_000_000n, maxPositionNotional: 200_000_000n, maxLeverageBps: 50_000,
        maxDailyLoss: 5_000_000n, maxDrawdownBps: 250, heartbeatLedgers: 12, unwindBounty: 1_000_000n,
      },
      usage: { inMarket: 100_000_000n, leverageBps: 33_333 },
    });
    expect(p.engine.getState()).toMatchObject({ clockSpeed: 10, now: p.engine.getState().feed!.observedAt });

    const openedAtMs = p.time.nowMs();
    expect(await secondsUntil(p, (row) => row.position === null, 60)).toBeGreaterThan(30);
    expect(await secondsUntil(p, (row) => row.position !== null, 60)).toBeLessThanOrEqual(6);

    const began = p.events.length;
    await p.time.advance(5 * 60_000 - (p.time.nowMs() - openedAtMs));
    const row = p.row();
    expect(row).toMatchObject({ mode: "Normal", agentRunning: true });
    expect(p.engine.getState().now).toBeGreaterThan(row.position?.unlocksAt ?? 0);
    const seen = p.events.slice(began).flatMap((ev) => (ev.event === "state" ? [ev.data.strategies[0]!] : []));
    expect(seen.every(({ unwindable, mode }) => unwindable === null && mode === "Normal")).toBe(true);
    expect(trades(p, row.mandateId).filter(({ kind }) => kind === "reduce").length).toBeGreaterThanOrEqual(4);
  });

  it("never jumps the price when a script starts", async () => {
    const p = await open();
    const price = () => p.engine.getState().feed!.price;
    const keepsPrice = async (what: string, act: () => Promise<unknown>) => {
      const before = price();
      await act();
      expect(price(), what).toBe(before);
    };
    const script = (name: string) => () => p.post("/api/scenario", { name });
    await p.pass(1);
    await keepsPrice("first demo", () => start(p));
    await p.pass(300);
    await keepsPrice("demo again", () => start(p));
    await p.pass(300);
    await keepsPrice("rally", script("rally"));
    await p.pass(30);
    await keepsPrice("practice after a rally", script("practice"));
    await p.pass(30);
    await keepsPrice("crash", script("crash"));
    await p.pass(80);
    await keepsPrice("demo after a crash", () => start(p));
  });

  it.each([
    ["while the position is still locked", 0],
    ["long after the lock ends", 60],
  ])("crashes %s: closing only, then flat and stopped, with no jump in price", async (_when, heldSeconds) => {
    const p = await open();
    await start(p);
    await secondsUntil(p, (row) => row.position !== null);
    await p.time.advance(heldSeconds * 1000);

    const shown = p.engine.getState().feed!.price;
    await crash(p);
    expect(p.engine.getState().feed!.price).toBe(shown);

    expect(await secondsUntil(p, (row) => row.mode === "ReduceOnly")).toBeLessThanOrEqual(4);
    expect(await secondsUntil(p, (row) => row.mode === "Stopped")).toBeLessThanOrEqual(5);
    const row = p.row();
    expect(row.position).toBeNull();
    expect(row.usage.inMarket).toBe(0n);
    expect(row.usage.dailyLoss).toBe(200_000_000n - row.equity);
    expect(row.usage.dailyLoss).toBeGreaterThan(row.limits.maxDailyLoss);
    expect(row.usage.dailyLoss).toBeLessThan(10_000_000n);
  });

  it("returns the money to the owner after a crash, a dead agent and a stranger's unwind", async () => {
    const p = await open();
    await start(p);
    const ownerBefore = p.ownerBalance() + 200_000_000n;
    await p.time.advance(8_000);
    const entry = p.row().position!;
    await crash(p);
    await secondsUntil(p, (row) => row.mode === "Stopped");

    const exit = p.events.flatMap((ev) =>
      ev.event === "decision" && ev.data.intent.kind === "reduce" && ev.data.outcome.kind === "simulated"
        ? [ev.data.outcome.fillPrice] : [],
    );
    expect(exit).toHaveLength(1);
    const realisedLoss = (entry.notional * (entry.entryPrice - exit[0]!)) / entry.entryPrice;

    expect(await unwind(p)).toEqual({ status: 409, body: { error: "Contract error #11 NotUnwindable" } });
    await kill(p);
    expect(p.row()).toMatchObject({ agentRunning: false, heartbeat: { sending: false } });
    const lapse = await secondsUntil(p, (row) => row.unwindable === "HeartbeatLapsed");
    expect(lapse).toBeGreaterThanOrEqual(4);
    expect(lapse).toBeLessThanOrEqual(7);

    const { body } = await unwind(p);
    expect(body).toMatchObject({ reason: "HeartbeatLapsed", bountyPaid: 1_000_000n, ownerBalanceAfter: p.ownerBalance() });
    expect(ownerBefore - p.ownerBalance()).toBe(body.bountyPaid + realisedLoss + 2n * EXEC_FEE);
    expect(p.row()).toMatchObject({
      lifecycle: "Unwound", equity: 0n, pnl: -(realisedLoss + 2n * EXEC_FEE),
      usage: { inMarket: 0n, dailyLoss: 0n, drawdownBps: 0 },
    });
  });

  it("never shows a trade's money without its position", async () => {
    const p = await open();
    await start(p);
    const began = p.events.length;
    await secondsUntil(p, (row) => row.position !== null);
    await crash(p);
    await secondsUntil(p, (row) => row.mode === "Stopped");

    const equities = p.events.slice(began).flatMap((ev) => (ev.event === "state" ? [ev.data.strategies[0]!.equity] : []));
    expect(equities.length).toBeGreaterThan(20);
    expect(equities.filter((equity) => equity < 190_000_000n || equity > 200_000_000n)).toEqual([]);
  });

  it("closes a dead agent's open position when a stranger unwinds", async () => {
    const p = await open();
    await start(p);
    await p.time.advance(3_000);
    await kill(p);
    const decisions = () => p.events.filter((ev) => ev.event === "decision").length;
    const decided = decisions();
    await secondsUntil(p, (row) => row.unwindable === "HeartbeatLapsed");
    expect(decisions()).toBe(decided);

    const { equity, position } = p.row();
    expect(position).not.toBeNull();
    const { body } = await unwind(p);
    expect(body.returnedToOwner + body.bountyPaid).toBe(equity - EXEC_FEE);
    expect(p.row()).toMatchObject({ lifecycle: "Unwound", position: null });
  });

  it("runs again from every phase, each time from the same start", async () => {
    const p = await open();
    const phases: Record<string, () => Promise<unknown>> = {
      "before the first price": async () => {},
      "before the open": () => p.time.advance(200),
      holding: () => p.time.advance(5_000),
      "mid-crash": async () => { await crash(p); await p.time.advance(600); },
      stopped: async () => { await crash(p); await p.time.advance(5_000); },
      "agent killed": () => kill(p),
      unwound: async () => { await kill(p); await p.time.advance(8_000); await unwind(p); },
      "back on the live price": () => p.post("/api/scenario", { name: null }),
      "started twice at once": () => Promise.all([start(p), start(p)]),
    };
    for (const [phase, reach] of Object.entries(phases)) {
      await reach();
      expect((await start(p)).status, phase).toBe(200);
      await p.time.advance(2_000);
      const { strategies, txs } = p.engine.getState();
      expect(strategies, phase).toHaveLength(1);
      expect(strategies[0], phase).toMatchObject({
        mode: "Normal", agentRunning: true, position: { notional: 100_000_000n }, heartbeat: { sending: true },
      });
      expect(txs.map((tx) => tx.mandateId), phase).toEqual(txs.map(() => p.row().mandateId));
      expect(p.ownerBalance(), phase).toBe(300_000_000n);
    }
  });
});

describe("starting one agent while another trades", () => {
  const PRACTICE_LOOP = 720;

  async function setUp(p: Practice, strategyKind: string): Promise<string> {
    const { mandateId } = (await p.post("/api/owner/actions", { kind: "deploy", strategyKind })).body;
    await p.post("/api/owner/actions", { kind: "deposit", mandateId, amount: "100000000" });
    await p.post("/api/owner/actions", { kind: "set-mode", mandateId, to: "Normal" });
    await p.post("/api/agent/start", { mandateId });
    await p.post("/api/scenario", { name: "practice" });
    return mandateId;
  }

  /** When the first agent sold, with another one started at this second of the market, or with none. */
  async function sales(strategyKind: string, at: number, startAnother: ((p: Practice) => Promise<unknown>) | null) {
    const p = await open();
    await p.post("/api/demo/owner");
    await p.pass(1);
    const first = await setUp(p, strategyKind);
    await p.pass(at);
    const since = p.engine.getState().now;
    await startAnother?.(p);
    await p.pass(PRACTICE_LOOP);
    const sold = trades(p, first).flatMap((trade) => (trade.kind === "reduce" ? [trade.at - since] : []));
    await p.stop();
    practice = null;
    return sold.filter((after) => after >= 0);
  }

  it.each(["trend", "breakout", "basis"])("never makes a %s agent sell sooner than it would have", async (kind) => {
    for (const at of [60, 200, 430, 445, 460, 700]) {
      const [alone = Infinity] = await sales(kind, at, null);
      for (const another of [start, (p: Practice) => setUp(p, "trend")]) {
        const [together = Infinity] = await sales(kind, at, another);
        expect(together, `${another === start ? "demo" : "setup"} at ${at}`).toBeGreaterThanOrEqual(alone);
      }
    }
  });

  it("lets a new agent trade within 3 seconds, however far on the market is", async () => {
    for (const at of [60, 200, 430, 600]) {
      const p = await open();
      await p.post("/api/demo/owner");
      await p.pass(1);
      await setUp(p, "trend");
      await p.pass(at);
      const second = await setUp(p, "trend");
      await p.time.advance(3_000);
      expect(trades(p, second).map(({ kind }) => kind), `at ${at}`).toEqual(["open"]);
      await p.stop();
      practice = null;
    }
  });
});

describe("starting the demo again", () => {
  const ids = (p: Practice) => p.engine.getState().strategies.map(({ mandateId }) => mandateId);

  it("keeps an agent the owner set up, its owner and its money", async () => {
    const p = await open();
    await p.post("/api/demo/owner");
    await p.pass(1);
    const { mandateId: own } = (await p.post("/api/owner/actions", { kind: "deploy", strategyKind: "breakout" })).body;
    await p.post("/api/owner/actions", { kind: "deposit", mandateId: own, amount: "50000000" });
    const wallet = p.ownerBalance();
    const owner = p.engine.getState().owner;

    const { mandateId: first } = (await start(p)).body;
    expect(ids(p)).toEqual([own, first]);
    const { mandateId: second } = (await start(p)).body;
    expect(ids(p)).toEqual([own, second]);

    expect(p.row()).toMatchObject({ mandateId: own, equity: 50_000_000n });
    expect(p.engine.getState().owner).toEqual(owner);
    expect(p.ownerBalance()).toBe(wallet);
    expect((await p.post("/api/owner/actions", { kind: "withdraw", mandateId: own, amount: "all" })).status).toBe(200);
  });

  it("keeps a demo agent once the owner has changed it", async () => {
    const p = await open();
    const { mandateId } = (await start(p)).body;
    await p.post("/api/owner/actions", { kind: "set-limits", mandateId, changes: { maxPositionNotional: "300000000" } });
    const { mandateId: next } = (await start(p)).body;
    expect(ids(p)).toEqual([mandateId, next]);
    expect(p.row()).toMatchObject({ agentRunning: true, limits: { maxPositionNotional: 300_000_000n } });
  });
});

it("makes the same decisions at the same Agent times at 1x and at 10x", async () => {
  async function run(speed: number) {
    const p = await open(speed);
    await p.pass(7);
    await start(p);
    await p.pass(63);
    await crash(p);
    await p.pass(41);
    await kill(p);
    await p.pass(70);
    await unwind(p);
    const log = p.events.flatMap((ev) => {
      if (ev.event === "tx") return [{ at: ev.data.at, did: ev.data.label.replace(/^\[paper\] /, "") }];
      if (ev.event !== "decision") return [];
      const { mandate, observation, ...decision } = ev.data;
      return [{ ...decision, price: observation.tick.price, equity: observation.equity }];
    });
    await p.stop();
    practice = null;
    return log;
  }
  const atRealSpeed = await run(1);
  expect(atRealSpeed.length).toBeGreaterThan(20);
  expect(await run(10)).toEqual(atRealSpeed);
});

describe("live price at 10x", () => {
  it("fetches at most every 5 real seconds and still ticks every half second", async () => {
    const p = await open();
    await p.time.advance(60_000);
    const gaps = p.fetchedAtMs.slice(1).map((at, i) => at - p.fetchedAtMs[i]!);
    expect(gaps).toEqual(gaps.map(() => 5_000));
    expect(gaps).toHaveLength(12);

    const ticks = p.events.flatMap((ev) => (ev.event === "tick" ? [ev.data.observedAt] : []));
    expect(ticks).toHaveLength(121);
    expect(ticks.slice(1).map((at, i) => at - ticks[i]!)).toEqual(Array(120).fill(5));
  });

  it("pauses the agent when the feed dies, and not before", async () => {
    const p = await open();
    await p.post("/api/demo/owner");
    const { body: { mandateId } } = await p.post("/api/owner/actions", { kind: "deploy", strategyKind: "trend" });
    await p.post("/api/owner/actions", { kind: "deposit", mandateId, amount: "200000000" });
    await p.post("/api/owner/actions", { kind: "set-mode", mandateId, to: "Normal" });
    await p.post("/api/agent/start", { mandateId });
    await p.time.advance(60_000);
    expect(p.row().mode).toBe("Normal");

    p.horizon.up = false;
    expect(await secondsUntil(p, (row) => row.mode === "Paused")).toBeLessThanOrEqual(12);
    const fetched = p.fetchedAtMs.length;
    await p.time.advance(10_000);
    expect(p.fetchedAtMs.length - fetched).toBe(4); // Horizon, then Coinbase, twice
  });
});

describe("live mode", () => {
  it("refuses a fast clock and the demo", async () => {
    const repoRoot = makeRepoRoot();
    try {
      expect(() => new AgentEngine({ repoRoot, runMode: "live", clock: new Clock(10) })).toThrow("real time");

      mkdirSync(join(repoRoot, ".local"));
      writeFileSync(join(repoRoot, ".local/report-signer.json"), JSON.stringify({ seedHex: "11".repeat(32) }));
      const live = new AgentEngine({ repoRoot, runMode: "live", aiEnv: {} });
      expect(live.getState().clockSpeed).toBe(1);
      await expect(live.startDemo()).rejects.toThrow("only runs in paper mode");
    } finally {
      rmSync(repoRoot, { recursive: true, force: true });
    }
  });

  it.each([0, 0.5, -1, Number.NaN, Number.POSITIVE_INFINITY])("no Clock runs at %s", (speed) => {
    expect(() => new Clock(speed)).toThrow("Clock speed");
  });
});
