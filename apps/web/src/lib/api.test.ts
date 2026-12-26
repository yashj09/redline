import { stringifyWithBigInt } from "@redline/core";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { startPractice, type Practice } from "../../../agent/src/practice.test-utils.js";
import { returnEverything, submitOwnerAction } from "./api";
import { parseConsoleState } from "./wire";

const agentFetch = vi.hoisted(() => vi.fn<(path: string, init: RequestInit) => Promise<Response>>());
vi.mock("@/lib/transport", () => ({ agentFetch }));

let practice: Practice;

beforeEach(async () => {
  practice = await startPractice();
  agentFetch.mockImplementation(async (path, init) => {
    const { status, body } = await practice.post(path, JSON.parse(String(init.body)));
    return new Response(stringifyWithBigInt(body), { status });
  });
  await practice.post("/api/demo/start");
});

afterEach(() => practice.stop());

const seen = () => {
  const { owner, strategies } = parseConsoleState(JSON.parse(stringifyWithBigInt(practice.engine.getState())));
  return { owner: owner!.address, account: strategies[0]! };
};
const returnAll = () => returnEverything(seen().account, seen().owner);

it("returns everything in one call while the money sits idle", async () => {
  expect(await returnAll()).toMatchObject({ status: "SUCCESS" });
  expect(practice.row()).toMatchObject({ lifecycle: "Unwound", equity: 0n, pnl: 0n });
  expect(practice.ownerBalance()).toBe(500_000_000n);
});

it("stops a locked trade from growing, and finishes when called again after the lock", async () => {
  await practice.pass(20);
  await expect(returnAll()).rejects.toThrow("#721 NotionalLocked");
  expect(practice.row()).toMatchObject({ lifecycle: "Killed", position: { side: "long" } });

  await practice.pass(30);
  const { equity } = practice.row();
  expect(await returnAll()).toMatchObject({ status: "SUCCESS" });
  expect(practice.ownerBalance()).toBe(300_000_000n + equity - 100_000n);
});

it("needs neither the Agent nor a lapsed Heartbeat", async () => {
  await practice.pass(60);
  await practice.post("/api/agent/stop", { mandateId: practice.row().mandateId });
  expect(practice.row()).toMatchObject({ agentRunning: false, unwindable: null, position: { side: "long" } });
  expect(await returnAll()).toMatchObject({ status: "SUCCESS" });
  expect(practice.row()).toMatchObject({ lifecycle: "Unwound", position: null });
});

it("withdraws what is free and says why it refuses the rest", async () => {
  await practice.pass(20);
  const { owner, account: { mandateId } } = seen();
  const withdraw = () => submitOwnerAction({ kind: "withdraw", mandateId, amount: "all" }, owner);
  expect((await withdraw()).tx.status).toBe("SUCCESS");
  expect(seen().account).toMatchObject({ mode: "Normal", withdrawable: 0n, position: { side: "long" } });
  await expect(withdraw()).rejects.toThrow("#14 InsufficientBalance");
});
