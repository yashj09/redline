import { Keypair } from "@stellar/stellar-sdk";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { startPractice, type Practice } from "./practice.test-utils.js";

const usdc = (amount: number) => BigInt(Math.round(amount * 1e7));

let practice: Practice;

const act = (kind: string, extra: Record<string, unknown> = {}) =>
  practice.post("/api/owner/actions", { kind, mandateId: practice.row().mandateId, ...extra });
const withdraw = (amount: bigint | "all") => act("withdraw", { amount: String(amount) });
const refused = (error: string) => ({ status: 409, body: { error: `Contract error ${error}` } });

beforeEach(async () => {
  practice = await startPractice();
});

afterEach(() => practice.stop());

/** 20 USDC in the Mandate and 10 of it long on 3 of margin. The live price never moves, so nothing else does. */
async function openTrade({ agentRunning }: { agentRunning: boolean }): Promise<void> {
  await practice.post("/api/demo/owner");
  await practice.pass(1);
  await practice.post("/api/owner/actions", { kind: "deploy", strategyKind: "trend" });
  await act("deposit", { amount: "200000000" });
  await act("set-mode", { to: "Normal" });
  if (agentRunning) await practice.post("/api/agent/start", { mandateId: practice.row().mandateId });
  await practice.pass(10);
  await practice.post("/api/agent/force-open", { mandateId: practice.row().mandateId });
  await practice.pass(10);
}

it("keeps the result from before a restart in the total, and money the Owner moves out of it", async () => {
  await openTrade({ agentRunning: false });
  const { pnl } = practice.row();
  expect(pnl).toBeLessThan(0n);
  expect(practice.row()).toMatchObject({ totalPnl: pnl, totalIsWhole: true });
  await act("set-mode", { to: "Stopped" });
  await act("set-mode", { to: "Normal" });
  expect(practice.row()).toMatchObject({ pnl: 0n, totalPnl: pnl });
  await withdraw(usdc(5));
  await act("set-mode", { to: "Normal" });
  expect(practice.row()).toMatchObject({ pnl: 0n, totalPnl: pnl });
});

describe("withdraw", () => {
  it.each([true, false])("is never a loss, with the agent running: %s", async (agentRunning) => {
    await openTrade({ agentRunning });
    const before = practice.row();
    const owned = practice.ownerBalance();
    expect(before).toMatchObject({ agentRunning, health: "ok", usage: { drawdownBps: 13 } });
    expect(before.pnl).toBeLessThan(0n);
    const began = practice.events.length;

    expect(await withdraw(usdc(10))).toMatchObject({
      status: 200, body: { status: "submitted", tx: { label: "[paper] withdraw 10.00 USDC", status: "SUCCESS" } },
    });
    expect(practice.ownerBalance()).toBe(owned + usdc(10));
    expect((await withdraw("all")).status).toBe(200);
    expect(practice.ownerBalance()).toBe(owned + before.withdrawable);
    expect(practice.row().equity).toBe(before.equity - before.withdrawable);

    await practice.pass(60);
    expect(practice.row()).toMatchObject({ mode: "Normal", agentRunning, position: before.position, health: "ok" });
    const states = practice.events.slice(began).flatMap((ev) => (ev.event === "state" ? ev.data.strategies : []));
    expect(states.length).toBeGreaterThan(10);
    for (const { pnl, usage } of states) expect({ pnl, usage }).toEqual({ pnl: before.pnl, usage: before.usage });
  });

  it("does not trip the brake when it lands in the middle of a tick", async () => {
    await openTrade({ agentRunning: true });
    const { usage } = practice.row();
    for (let microtasks = 0; microtasks < 12; microtasks += 1) {
      const stop = practice.engine.subscribe(async (ev) => {
        if (ev.event !== "tick") return;
        stop();
        for (let i = 0; i < microtasks; i += 1) await null;
        await withdraw(usdc(1.4));
      });
      await practice.pass(10);
    }
    expect(practice.row()).toMatchObject({ withdrawable: usdc(16.98 - 12 * 1.4), mode: "Normal", usage });
  });

  it("pays out exactly what the row offers, keeping the fee that closes the trade", async () => {
    await openTrade({ agentRunning: false });
    const offered = practice.row().withdrawable;
    expect(offered).toBe(usdc(20 - 3 - 0.01 - 0.01));

    expect(await withdraw(offered + 1n)).toEqual(refused("#14 InsufficientBalance"));
    expect(await withdraw(0n)).toEqual(refused("#14 InsufficientBalance"));
    expect(await withdraw(-1n)).toEqual(refused("#14 InsufficientBalance"));
    expect((await withdraw("all")).body.tx.label).toBe("[paper] withdraw 16.98 USDC");
    expect(practice.row().withdrawable).toBe(0n);
    expect(await withdraw("all")).toEqual(refused("#14 InsufficientBalance"));
  });

  it("works after a kill and not after an unwind", async () => {
    await openTrade({ agentRunning: false });
    await act("kill");
    expect((await withdraw(usdc(1))).status).toBe(200);
    await practice.pass(30);
    await act("unwind");
    expect(practice.row().withdrawable).toBe(0n);
    expect(await withdraw(usdc(1))).toEqual(refused("#3 NotActive"));
  });

  it("asks for an amount, and for the Owner of this Mandate", async () => {
    await openTrade({ agentRunning: false });
    expect((await act("withdraw")).status).toBe(400);
    expect((await act("withdraw", { amount: "1.5" })).status).toBe(400);

    await practice.post("/api/owner/connect", { address: Keypair.random().publicKey() });
    const newcomer = practice.ownerBalance();
    expect((await withdraw("all")).status).toBe(409);
    expect(practice.ownerBalance()).toBe(newcomer);
  });
});

describe("kill and unwind by the Owner", () => {
  it("returns everything once the trade unlocks, and pays the bounty to the Owner", async () => {
    await openTrade({ agentRunning: true });
    const { equity, pnl } = practice.row();
    const owned = practice.ownerBalance();
    expect(await act("unwind")).toEqual(refused("#11 NotUnwindable"));

    expect((await act("kill")).status).toBe(200);
    expect(await act("unwind")).toEqual(refused("#721 NotionalLocked"));
    expect(practice.row()).toMatchObject({ lifecycle: "Killed", unwindable: "Killed", position: { side: "long" }, equity });

    await practice.pass(30);
    expect(await act("unwind")).toMatchObject({ status: 200, body: { tx: { label: "[paper] owner unwind()" } } });
    const closingFee = usdc(0.01);
    expect(practice.ownerBalance()).toBe(owned + equity - closingFee);
    expect(practice.row()).toMatchObject({
      lifecycle: "Unwound", position: null, equity: 0n, pnl: pnl - closingFee, agentRunning: false,
    });
  });
});
