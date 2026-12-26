import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { AgentEngine } from "@redline/agent/engine";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { parseConsoleState, parseTxRecord } from "../lib/wire";
import { createInPageAgent } from "./in-page-agent";
import { createHash } from "./node/crypto";
import { dirname, resolve as browserResolve } from "./node/path";

const repoRoot = mkdtempSync(join(tmpdir(), "redline-in-page-"));
let engine: AgentEngine;
let agent: ReturnType<typeof createInPageAgent>;

async function call(path: string, body?: unknown) {
  const res = await agent.fetch(
    path,
    body === undefined ? undefined : { method: "POST", body: JSON.stringify(body) },
  );
  return { status: res.status, json: await res.json() };
}

beforeAll(async () => {
  mkdirSync(join(repoRoot, "deployments"));
  copyFileSync(resolve("deployments/testnet.json"), join(repoRoot, "deployments/testnet.json"));
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({ bids: [{ price: "0.1162" }], asks: [{ price: "0.1164" }] })),
  );
  engine = new AgentEngine({ repoRoot, runMode: "paper", aiEnv: {} });
  agent = createInPageAgent(engine.init().then(() => engine));
});

afterAll(async () => {
  await engine.shutdown();
  vi.unstubAllGlobals();
  rmSync(repoRoot, { recursive: true, force: true });
});

describe("in-page Agent", () => {
  it("deploys and funds a Mandate, and never links simulated transactions to an explorer", async () => {
    await call("/api/demo/owner", {});
    const deployed = await call("/api/owner/actions", { kind: "deploy", strategyKind: "trend" });
    expect(deployed.status).toBe(200);
    await call("/api/owner/actions", {
      kind: "deposit",
      mandateId: deployed.json.mandateId,
      amount: "200000000",
    });
    const forced = await call("/api/agent/force-open", { mandateId: deployed.json.mandateId });
    expect(parseTxRecord(forced.json.tx)).toMatchObject({ status: "FAILED", explorerUrl: null });

    const state = parseConsoleState((await call("/api/state")).json);
    expect(state.runMode).toBe("paper");
    expect(state.strategies[0]?.equity).toBe(200_000_000n);
    expect(state.txs.length).toBeGreaterThanOrEqual(3);
    expect(state.txs.map((tx) => tx.explorerUrl)).toEqual(state.txs.map(() => null));
  });

  it("answers bad requests with the local Agent's status codes", async () => {
    expect((await call("/api/agent/start", {})).status).toBe(400);
    expect((await call("/api/nope")).status).toBe(404);
    const malformed = await agent.fetch("/api/agent/start", { method: "POST", body: "{" });
    expect(malformed.status).toBe(400);
  });

  it("streams state until closed", async () => {
    const events = agent.openEvents();
    const seen: string[] = [];
    events.addEventListener("state", (ev) => seen.push((ev as MessageEvent).data));
    await new Promise<void>((done) => {
      events.onopen = () => done();
    });
    expect(parseConsoleState(JSON.parse(seen[0]!)).network).toBe("testnet");
    events.close();
    const count = seen.length;
    await call("/api/demo/owner", {});
    expect(seen).toHaveLength(count);
  });
});

describe("browser stand-ins for Node modules", () => {
  it("resolve paths and hash like Node", () => {
    expect(browserResolve("/", "deployments/testnet.json")).toBe("/deployments/testnet.json");
    expect(browserResolve("/a/b", "../c")).toBe("/a/c");
    expect(browserResolve("/a", "/b")).toBe("/b");
    expect(dirname("/a/b/c.json")).toBe("/a/b");
    expect(createHash("sha256").update("ab").update("c").digest("hex")).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
  });
});
