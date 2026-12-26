import { parseContractId } from "@redline/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { startPractice, type Practice } from "./practice.test-utils.js";

let practice: Practice;
let mandateId: string;

async function deploy(limits: Record<string, unknown> = {}): Promise<string> {
  await practice.post("/api/demo/owner");
  const deployed = await practice.post("/api/owner/actions", { kind: "deploy", strategyKind: "trend", limits });
  return deployed.body.mandateId;
}

const act = (kind: string, extra: Record<string, unknown> = {}) =>
  practice.post("/api/owner/actions", { kind, mandateId, ...extra });
const forceOpen = (order: Record<string, unknown> = {}) =>
  practice.post("/api/agent/force-open", { mandateId, ...order });

beforeEach(async () => {
  practice = await startPractice();
  await practice.pass(1);
  mandateId = await deploy();
  await act("deposit", { amount: "400000000" });
  await act("set-mode", { to: "Normal" });
});

afterEach(() => practice.stop());

describe("paper force-open", () => {
  it("never pushes the position past its limit, however often it is called", async () => {
    const results = [];
    for (let i = 0; i < 6; i += 1) results.push((await forceOpen()).body);

    expect(results.map((r) => r.contractErrorCode)).toEqual([null, null, 9, 9, 9, 9]);
    expect(results.map((r) => r.tx.status)).toEqual([
      "SUCCESS", "SUCCESS", "FAILED", "FAILED", "FAILED", "FAILED",
    ]);
    expect(practice.row().position?.notional).toBe(200_000_000n);
    expect(practice.row().usage.inMarket).toBe(200_000_000n);
  });

  it("asks for the requested size and leverage", async () => {
    expect((await forceOpen({ notional: "500000000" })).body).toMatchObject({
      contractErrorCode: 7, tx: { status: "FAILED", error: "Contract error #7 OrderTooLarge" },
    });
    expect((await forceOpen({ leverageBps: 50_001 })).body.contractErrorCode).toBe(8);
    expect((await forceOpen({ notional: "80000000", leverageBps: 50_000 })).body.contractErrorCode).toBeNull();
    expect(practice.row().position).toMatchObject({ notional: 80_000_000n, margin: 16_000_000n });
  });

  it("logs a refusal and a fill with the agent's own decisions, and leaves out the holds on request", async () => {
    await practice.post("/api/agent/start", { mandateId });
    await forceOpen({ notional: "500000000" });
    await forceOpen();
    await practice.pass(20);

    const id = parseContractId(mandateId);
    const acted = practice.engine.getDecisions(id, 100, true);
    expect(acted).toMatchObject([
      { intent: { kind: "open", notional: "100000000" }, outcome: { kind: "simulated", fillNotional: "100000000" } },
      {
        intent: { kind: "open", notional: "500000000" },
        verdict: { kind: "blocked", by: "chain", reason: "Contract error #7 OrderTooLarge" },
        outcome: { kind: "skipped" },
      },
    ]);
    expect(practice.engine.getDecisions(id, 100).length).toBeGreaterThan(acted.length);
    expect(practice.engine.getDecisions(id, 1, true)).toEqual(acted.slice(0, 1));
  });

  it("opens 10 USDC on 3 USDC of margin by default", async () => {
    await forceOpen();
    expect(practice.row().position).toMatchObject({ notional: 100_000_000n, margin: 30_000_000n });
  });

  it("rejects malformed orders before they reach the Mandate", async () => {
    for (const order of [
      { notional: "0" }, { notional: "-1" }, { notional: "1.5" }, { notional: null },
      { leverageBps: 0 }, { leverageBps: "50000" }, { leverageBps: 1.5 },
    ]) {
      expect((await forceOpen(order)).status, JSON.stringify(order)).toBe(400);
    }
    expect(practice.row().position).toBeNull();
  });

  it("reports the lifecycle and mode codes, and a failed margin transfer without a Mandate code", async () => {
    await act("set-mode", { to: "ReduceOnly" });
    expect((await forceOpen()).body.contractErrorCode).toBe(4);
    await act("kill");
    expect((await forceOpen()).body.contractErrorCode).toBe(3);

    mandateId = await deploy();
    await act("set-mode", { to: "Normal" });
    expect((await forceOpen()).body).toMatchObject({ contractErrorCode: null, tx: { status: "FAILED" } });
  });
});

it("blocks a practice agent's trade once its Mandate has expired, and keeps the agent running", async () => {
  mandateId = await deploy({ expiresAtLedger: 1_002 });
  await act("deposit", { amount: "200000000" });
  await act("set-mode", { to: "Normal" });
  await practice.pass(10);
  await practice.post("/api/agent/start", { mandateId });
  await practice.post("/api/scenario", { name: "rally" });
  await practice.pass(60);

  const opens = practice.events.flatMap((ev) =>
    ev.event === "decision" && ev.data.intent.kind === "open" ? [ev.data] : [],
  );
  expect(opens[0]).toMatchObject({
    verdict: { kind: "blocked", by: "chain", reason: "Contract error #10 Expired" },
    outcome: { kind: "skipped" },
  });
  expect(practice.engine.getState().strategies.at(-1)).toMatchObject({ agentRunning: true, position: null });
});
