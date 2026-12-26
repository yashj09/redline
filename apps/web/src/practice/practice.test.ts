import { stringifyWithBigInt } from "@redline/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { startPractice, type Practice } from "../../../agent/src/practice.test-utils.js";
import type { ContractAnswer } from "../lib/contract-check";
import { parseConsoleState, parseDecisionView, parseTokenAmount, tokenAmountToNumber, type ContractId } from "../lib/wire";
import type { Scene } from "../stage/scene";
import type { AgentLink, EngineNews } from "./agent-link";
import { PracticeStore } from "./store";

const overTheWire = (value: unknown) => JSON.parse(stringifyWithBigInt(value)) as unknown;
const FRAME_MS = 50;

let practice: Practice;
let store: PracticeStore;
let seen: Scene[];
let priceUp: boolean;
let answers: { notional: bigint; reply: (answer: ContractAnswer) => void }[];

/** The real Agent, on fake time, behind the same link the page uses. */
function realAgent(p: Practice): AgentLink {
  const read = () => {
    const state = parseConsoleState(overTheWire(p.engine.getState()));
    if (priceUp) return state;
    const flat = state.strategies.map((row) => ({ ...row, usage: { ...row.usage, inMarket: parseTokenAmount(0) } }));
    return { ...state, feed: null, strategies: flat };
  };
  return {
    async start() {
      const { body } = await p.post("/api/demo/start");
      return { mandate: body.mandateId as ContractId, state: read() };
    },
    async crash() { await p.post("/api/scenario", { name: "crash" }); },
    async kill(mandateId) {
      await p.post("/api/agent/heartbeat", { sending: false, mandateId });
      await p.post("/api/agent/stop", { mandateId });
    },
    async restart(mandateId) {
      await p.post("/api/owner/actions", { kind: "set-mode", mandateId, to: "Normal" });
      await p.post("/api/scenario", { name: "practice" });
    },
    async close(mandateId) {
      const { status, body } = await p.post("/api/unwind/stranger", { mandateId });
      if (status !== 200) throw new Error("not yet");
      return { returned: tokenAmountToNumber(body.returnedToOwner), fee: tokenAmountToNumber(body.bountyPaid) };
    },
    follow(onNews: (news: EngineNews) => void) {
      return p.engine.subscribe((event) => {
        if (event.event === "decision") onNews({ decision: parseDecisionView(overTheWire(event.data)) });
        if (event.event === "state") onNews({ state: read() });
      });
    },
  };
}

beforeEach(async () => {
  practice = await startPractice();
  priceUp = true;
  answers = [];
  seen = [];
  store = new PracticeStore({
    openLink: async () => realAgent(practice),
    askContract: (notional) => new Promise((reply) => answers.push({ notional, reply })),
    now: () => practice.time.nowMs(),
  });
  store.subscribe(() => seen.push(store.getView().scene));
  practice.time.every(FRAME_MS, store.tick);
});

afterEach(async () => {
  store.dispose();
  await practice.stop();
});

const scene = () => store.getView().scene;
const pass = (ms: number) => practice.time.advance(ms);
const phases = () => seen.map((s) => s.phase).filter((phase, i, all) => phase !== all[i - 1]);

async function until(phase: Scene["phase"], patience = 20_000): Promise<number> {
  for (let ms = 0; ms <= patience; ms += FRAME_MS) {
    if (scene().phase === phase) return ms;
    await pass(FRAME_MS);
  }
  throw new Error(`Never reached ${phase}, still ${scene().phase}`);
}

async function openTrade(): Promise<void> {
  void store.start();
  await until("trading");
}

describe("the practice run on stage", () => {
  it("waits at $0, then stands at $10 and says what the Agent did and why", async () => {
    expect(scene()).toMatchObject({ phase: "waiting", money: 0, empty: "Waiting for its first trade" });
    await openTrade();
    expect(scene()).toMatchObject({ money: 10, room: "$10 of room left", grabbable: true, lead: 0 });
    expect(scene().status).toMatch(/^Bought \$10 of XLM at \$0\.11\d\d\.$/);
    expect(scene().statusWhy).toBe("The price was rising.");
    expect(store.getView().history.acts).toHaveLength(1);
  });

  it("shows every step of a crash in order, each long enough to read", async () => {
    await openTrade();
    await pass(1_000);
    seen = [];
    store.act("crash");
    expect(await until("falling")).toBeLessThanOrEqual(100);
    expect(await until("closing-only")).toBeGreaterThanOrEqual(1_200);
    expect(scene().loss!.amount).toBeGreaterThan(0.5);
    expect(await until("locked")).toBeGreaterThanOrEqual(1_200);
    expect(phases()).toEqual(["trading", "falling", "closing-only", "locked"]);

    const row = practice.row();
    expect(scene().loss).toEqual({ amount: Number(row.usage.dailyLoss) / 1e7, brake: 0.5 });
    expect(scene().money).toBe(0);
    expect(scene().moves.map((move) => move.action)).toEqual([null, "restart", "kill"]);
    expect(scene().moves[0].why).not.toBe("");
  });

  it("never narrates a step before it is on stage", async () => {
    await openTrade();
    store.act("crash");
    await until("closing-only");
    const early = seen.filter((s) => s.phase === "falling").map((s) => s.status);
    expect(early.every((status) => !/Locked|closing only|Sold/.test(status))).toBe(true);
  });

  it("goes from a dead agent to money back, and runs again", async () => {
    await openTrade();
    store.act("kill");
    await until("silent");
    expect(scene().moves.map((move) => move.action)).toEqual([null, null, null]);
    expect(scene().moves[2].why).toMatch(/to go/);
    const lapse = await until("claimable");
    expect(lapse).toBeGreaterThan(4_000);
    expect(lapse).toBeLessThan(7_000);

    store.act("close");
    await until("closed");
    const { returned } = store.getStage().payout!;
    expect(scene().money).toBe(returned);
    expect(scene().voice!.detail).toBe(`$${returned.toFixed(2)} back to you. $0.10 thank-you fee to whoever closed it.`);

    store.act("start");
    expect(scene()).toMatchObject({ phase: "waiting", money: 0, yours: false });
    await until("trading");
    expect(scene().money).toBe(10);
  });

  it("closes a dead agent after a crash with the crash's loss taken off", async () => {
    await openTrade();
    store.act("crash");
    await until("locked");
    store.act("kill");
    await until("claimable");
    const { equity } = practice.row();
    expect(scene().money).toBe(Number(equity) / 1e7);
    store.act("close");
    await until("closed");
    expect(store.getStage().payout!.returned).toBeCloseTo(Number(equity) / 1e7 - 0.1, 5);
  });

  it("sells and buys again on its own, and says what it is waiting for in between", async () => {
    await openTrade();
    await until("waiting", 60_000);
    expect(scene()).toMatchObject({ money: 0, empty: "Waiting for its next trade", statusWhy: "The price turned around." });
    expect(scene().status).toMatch(/^Sold \$10 of XLM/);
    expect(scene().moves[1]).toMatchObject({ action: null, why: "Between trades" });
    expect(scene().moves[0].action).toBe("break");
    expect(await until("trading")).toBeLessThanOrEqual(6_000);
    store.act("crash");
    await until("locked");
  });

  it.each([0, 3_000, 8_000, 30_000])("trades again when the owner restarts it %s ms after it locked, with the brake measured from there", async (wait) => {
    await openTrade();
    expect(store.getView().history.restarted).toBe(false);
    store.act("crash");
    await until("locked");
    await pass(wait);
    store.act("restart");
    expect(await until("trading")).toBeLessThanOrEqual(3_000);
    expect(store.getView().history.restarted).toBe(true);
    await pass(1_000);
    expect(practice.row().mode).toBe("Normal");
    expect(scene().loss).toBeNull();
    expect(scene().money).toBe(10);
    store.act("crash");
    await until("locked");
    expect(scene().loss!.amount).toBeLessThan(1);
  });

  it.each(["waiting", "falling", "closing-only", "locked", "silent"] as const)(
    "starts over cleanly while %s",
    async (phase) => {
      void store.start();
      if (phase !== "waiting") {
        await until("trading");
        store.act(phase === "silent" ? "kill" : "crash");
        await until(phase);
      }
      store.act("start");
      store.act("start");
      expect(scene()).toMatchObject({ phase: "waiting", money: 0, loss: null });
      seen = [];
      await until("trading");
      await pass(5_000);
      expect(phases()).toEqual(["waiting", "trading"].slice(phases()[0] === "trading" ? 1 : 0));
      expect(scene()).toMatchObject({ phase: "trading", money: 10 });
    },
  );

  it("ignores moves that do not apply, however fast they come", async () => {
    await openTrade();
    for (let i = 0; i < 5; i += 1) {
      store.act("crash");
      store.act("kill");
      store.act("break");
      store.grab();
      store.drag(50);
      store.release();
    }
    expect(answers).toHaveLength(0);
    await until("locked");
    expect(practice.row()).toMatchObject({ mode: "Stopped", agentRunning: true });
  });

  it("carries on after a visit elsewhere, and starts over if the agent was closed or its line moved", async () => {
    await openTrade();
    const { mandate } = store.getStage();
    store.resume();
    expect(store.getStage()).toMatchObject({ mandate, run: 1 });

    await practice.post("/api/owner/actions", {
      kind: "set-limits", mandateId: mandate, changes: { maxPositionNotional: "300000000" },
    });
    store.resume();
    await until("trading");
    expect(store.getStage().mandate).not.toBe(mandate);
    expect(practice.engine.getState().strategies.map(({ mandateId }) => String(mandateId))).toContain(mandate);
  });

  it("says so when no price arrives, and clears it once one does", async () => {
    priceUp = false;
    void store.start();
    await pass(5_000);
    expect(scene()).toMatchObject({ phase: "waiting", trouble: null });
    await pass(2_000);
    expect(scene().trouble?.text).toContain("No live XLM price");
    expect(scene().moves[0].action).toBe("break");
    priceUp = true;
    store.act("start");
    expect(scene().trouble).toBeNull();
    await until("trading");
  });

  it("offers another try when the Agent does not start", async () => {
    const offline = new PracticeStore({
      openLink: () => Promise.reject(new Error("offline")),
      askContract: () => Promise.reject(new Error("not asked")),
      now: () => 0,
    });
    await offline.start();
    expect(offline.getView().scene.trouble).toMatchObject({ retry: "Try again" });
    expect(offline.getView().scene.moves[0].action).toBe("break");
  });
});

describe("asking the contract", () => {
  it("stops the money at the line while the ask goes past it", async () => {
    await openTrade();
    store.grab();
    store.drag(37.128);
    expect(scene()).toMatchObject({ money: 20, ghost: 37.13, note: [{ text: "You asked for $37.13" }] });
    store.drag(18.5);
    expect(scene()).toMatchObject({ money: 18.5, ghost: null, voice: null });
    store.cancel();
    expect(scene()).toMatchObject({ money: 10, answer: null });
  });

  it("asks once per release and shows only the contract's own answer", async () => {
    await openTrade();
    store.act("break");
    store.act("break");
    await pass(1_000);
    expect(answers.map(({ notional }) => notional)).toEqual([500_000_000n]);
    expect(scene()).toMatchObject({ refused: false, answer: null });

    answers[0]!.reply({ kind: "refused", ledger: 7, elapsedMs: 640 });
    await pass(0);
    expect(scene()).toMatchObject({ refused: true, money: 10, lead: 1 });
    expect(scene().answer!.head).toBe("$50.00 is over your $20.00 limit.");

    store.try(20);
    expect(answers[1]!.notional).toBe(200_000_000n);
    answers[1]!.reply({ kind: "within-limits", ledger: 8, elapsedMs: 500 });
    await pass(0);
    expect(scene().answer!.head).toBe("$20.00 is fine for one trade.");

    store.try(20.01);
    expect(answers[2]!.notional).toBe(200_100_000n);
  });

  it("works before the Agent is ready, and never turns silence into a verdict", async () => {
    store.act("break");
    await pass(1_000);
    answers[0]!.reply({ kind: "unavailable", reason: "Could not reach Stellar testnet" });
    await pass(0);
    expect(scene()).toMatchObject({ refused: false, note: [{ text: "No answer from testnet" }] });
    expect(scene().answer).toMatchObject({ showRefusedTx: true, head: "No verdict this time." });
  });

  it("drops an answer that arrives after the market crashed", async () => {
    await openTrade();
    store.try(50);
    store.act("crash");
    await until("locked");
    answers[0]!.reply({ kind: "refused", ledger: 7, elapsedMs: 640 });
    await pass(0);
    expect(scene()).toMatchObject({ phase: "locked", refused: false });
  });
});
