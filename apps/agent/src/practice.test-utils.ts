import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Clock, type TimeSource } from "@redline/core";
import { vi } from "vitest";
import { AgentEngine, type AgentEvent } from "./engine.js";
import { handleApiRequest } from "./router.js";

/** Real time that only moves when a test says so. */
export class FakeTime implements TimeSource {
  private ms = 1_798_000_000_000;
  private readonly timers = new Set<{ dueMs: number; readonly everyMs: number; readonly fn: () => void }>();

  nowMs(): number {
    return this.ms;
  }

  every(everyMs: number, fn: () => void): () => void {
    const timer = { dueMs: this.ms + everyMs, everyMs, fn };
    this.timers.add(timer);
    return () => this.timers.delete(timer);
  }

  async advance(ms: number): Promise<void> {
    const endMs = this.ms + ms;
    await settle();
    for (;;) {
      const next = [...this.timers].sort((a, b) => a.dueMs - b.dueMs)[0];
      if (!next || next.dueMs > endMs) break;
      this.ms = next.dueMs;
      next.dueMs += next.everyMs;
      next.fn();
      await settle();
    }
    this.ms = endMs;
  }
}

const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

export function makeRepoRoot(): string {
  const repoRoot = mkdtempSync(join(tmpdir(), "redline-practice-"));
  mkdirSync(join(repoRoot, "deployments"));
  copyFileSync("deployments/testnet.json", join(repoRoot, "deployments/testnet.json"));
  return repoRoot;
}

/** A paper Agent behind its API, on fake time and a fake Horizon order book. */
export async function startPractice(speed = 10) {
  const repoRoot = makeRepoRoot();
  const time = new FakeTime();
  const fetchedAtMs: number[] = [];
  const horizon = { up: true };
  vi.stubGlobal("fetch", async () => {
    fetchedAtMs.push(time.nowMs());
    if (!horizon.up) throw new Error("offline");
    return Response.json({ bids: [{ price: "0.1162" }], asks: [{ price: "0.1164" }] });
  });
  vi.spyOn(console, "error").mockImplementation(() => {});

  const engine = new AgentEngine({ repoRoot, runMode: "paper", aiEnv: {}, clock: new Clock(speed, time) });
  const events: AgentEvent[] = [];
  engine.subscribe((ev) => events.push(ev));
  await engine.init();

  async function post(path: string, body: Record<string, unknown> = {}) {
    const reply = await handleApiRequest(engine, {
      method: "POST", path, query: new URLSearchParams(), readBody: async () => body,
    });
    return { status: reply.status, body: reply.body as any };
  }

  return {
    engine, time, events, horizon, fetchedAtMs, post,
    /** Moves the Agent's own time on by this many seconds. */
    pass: (seconds: number) => time.advance((seconds * 1000) / speed),
    row: () => engine.getState().strategies[0]!,
    ownerBalance: () => engine.getMeta().ownerUsdcBalance!,
    async stop() {
      await engine.shutdown();
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
      rmSync(repoRoot, { recursive: true, force: true });
    },
  };
}

export type Practice = Awaited<ReturnType<typeof startPractice>>;
