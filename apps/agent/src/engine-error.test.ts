import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import {
  SimulatedVenueAdapter,
  parseCoinbaseSpot,
  parseContractId,
  parseUnixSeconds,
  type PriceTick,
} from "@redline/core";
import { describe, expect, it, vi } from "vitest";
import { AgentEngine } from "./engine.js";

describe("AgentEngine runner fatal error handling", () => {
  it("marks the strategy stopped/errored when runner.run() rejects on a non-transient error", async () => {
    const repoRoot = mkdtempSync(join(process.cwd(), ".engine-err-test-"));
    mkdirSync(join(repoRoot, "deployments"));
    copyFileSync("deployments/testnet.json", join(repoRoot, "deployments/testnet.json"));

    const engine = new AgentEngine({ repoRoot, runMode: "paper" });
    const listeners: Array<(tick: PriceTick) => void> = [];
    vi.spyOn(engine.priceSource, "subscribe").mockImplementation((feed, notify) => {
      listeners.push(notify);
      if (listeners.length === 1) {
        notify(parseCoinbaseSpot({ data: { amount: "0.12" } }, feed, parseUnixSeconds(1_798_000_000)));
      }
      return () => {
        const idx = listeners.indexOf(notify);
        if (idx >= 0) listeners.splice(idx, 1);
      };
    });

    try {
      await engine.init();
      await engine.createDemoOwner();
      const deployRes = await engine.executeOwnerAction({
        kind: "deploy",
        strategyKind: "trend",
        limits: {
          maxOrderNotional: 100_000_000n as never,
          maxPositionNotional: 200_000_000n as never,
          maxLeverageBps: 50_000 as never,
          expiresInLedgers: 17_280,
          heartbeatLedgers: 12,
          unwindBounty: 1_000_000n as never,
          maxDailyLoss: 5_000_000n as never,
          maxDrawdownBps: 250 as never,
        },
      });
      const mandateId = parseContractId(deployRes.mandateId!);

      vi.spyOn(SimulatedVenueAdapter.prototype, "positions").mockRejectedValueOnce(
        new Error("fatal decode corruption"),
      );

      await engine.startAgent(mandateId);
      expect(engine.getState().strategies[0]?.agentRunning).toBe(true);
      expect(engine.getState().strategies[0]?.agentStatus).toBe("running");

      const tick = parseCoinbaseSpot(
        { data: { amount: "0.121" } },
        engine.venue.feedId,
        parseUnixSeconds(Math.floor(Date.now() / 1000)),
      );
      for (const fn of [...listeners]) fn(tick);

      await vi.waitFor(() => {
        const row = engine.getState().strategies[0];
        expect(row?.agentRunning).toBe(false);
        expect(row?.agentStatus).toBe("errored");
        expect(row?.agentError).toContain("fatal decode corruption");
      });
    } finally {
      vi.restoreAllMocks();
      await engine.shutdown();
      rmSync(repoRoot, { recursive: true, force: true });
    }
  });
});
