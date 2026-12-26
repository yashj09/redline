import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { startPractice, type Practice } from "./practice.test-utils.js";

let practice: Practice;

const act = (kind: string, extra: Record<string, unknown> = {}) =>
  practice.post("/api/owner/actions", { kind, mandateId: practice.row().mandateId, ...extra });
const change = (changes: Record<string, unknown>) => act("set-limits", { changes });
const askFor = async (notional: string) =>
  (await practice.post("/api/agent/force-open", {
    mandateId: practice.row().mandateId, notional, leverageBps: 50_000,
  })).body.contractErrorCode;

beforeEach(async () => {
  practice = await startPractice();
  await practice.post("/api/demo/owner");
  await practice.pass(1);
  await practice.post("/api/owner/actions", { kind: "deploy", strategyKind: "trend" });
  await act("deposit", { amount: "200000000" });
  await act("set-mode", { to: "Normal" });
});

afterEach(() => practice.stop());

describe("set-limits", () => {
  it("moves the line under a running agent, and keeps every limit it was not asked to change", async () => {
    await practice.post("/api/agent/start", { mandateId: practice.row().mandateId });
    await practice.pass(10);
    const before = practice.row().limits;
    expect(await askFor("300000000")).toBe(7);

    const moved = { maxOrderNotional: 300_000_000n, maxPositionNotional: 300_000_000n };
    expect(await change({ maxOrderNotional: "300000000", maxPositionNotional: "300000000" }))
      .toMatchObject({ status: 200, body: { status: "submitted", tx: { status: "SUCCESS" } } });
    expect(practice.row()).toMatchObject({ agentRunning: true, limits: { ...before, ...moved } });

    await practice.pass(20);
    expect(practice.row().limits).toEqual({ ...before, ...moved });
    expect(await askFor("300000000")).toBeNull();
  });

  it("gives a running agent the new loss brake", async () => {
    await practice.post("/api/agent/start", { mandateId: practice.row().mandateId });
    await askFor("100000000");
    await practice.pass(10);
    expect(practice.row()).toMatchObject({ mode: "Normal", usage: { drawdownBps: 13 } });

    await change({ maxDrawdownBps: 5 });
    await practice.pass(20);
    expect(practice.row().mode).not.toBe("Normal");
  });

  it("renews the expiry from now", async () => {
    const { heartbeat } = practice.row();
    await change({ expiresInLedgers: 50_000 });
    expect(practice.row().limits.expiresAtLedger).toBe(heartbeat.currentLedger + 50_000);
  });

  it("refuses limits that make no sense, and changes nothing", async () => {
    const before = practice.row().limits;
    expect((await change({ maxPositionNotional: "1" })).status).toBe(400);
    expect((await change({ expiresInLedgers: 5 })).status).toBe(400);
    expect((await change({ unwindBounty: "0" })).status).toBe(400);
    expect((await change({})).status).toBe(400);
    expect(practice.row().limits).toEqual(before);

    await act("kill");
    expect(await change({ maxLeverageBps: 20_000 })).toEqual({
      status: 409, body: { error: "Contract error #3 NotActive" },
    });
  });
});
