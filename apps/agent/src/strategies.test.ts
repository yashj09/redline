import { once } from "node:events";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseCoinbaseSpot, parseContractId, parseUnixSeconds } from "@redline/core";
import { expect, it, vi } from "vitest";
import { AgentEngine } from "./engine.js";
import { createAgentHttpServer } from "./server.js";
import { listStoredMandateConfigs, loadMandateConfig, mandateConfigPath } from "./store.js";

it("serves registry metadata, persists selection and rejects active or exposed strategy changes", async () => {
  const repoRoot = mkdtempSync(join(process.cwd(), ".strategy-test-"));
  mkdirSync(join(repoRoot, "deployments"));
  copyFileSync("deployments/testnet.json", join(repoRoot, "deployments/testnet.json"));
  const engine = new AgentEngine({ repoRoot, runMode: "paper" });
  vi.spyOn(engine.priceSource, "subscribe").mockReturnValue(() => {}).mockImplementationOnce((feed, notify) => {
    notify(parseCoinbaseSpot({ data: { amount: "0.11" } }, feed, parseUnixSeconds(1797941113)));
    return () => {};
  });
  const server = createAgentHttpServer(engine);
  try {
    await engine.init();
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Missing test server port");
    const url = `http://127.0.0.1:${address.port}/api`;
    const post = (path: string, body: object) =>
      fetch(url + path, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    const strategies = await (await fetch(url + "/strategies")).json();
    expect(strategies).toMatchObject([
      { id: "trend" }, { id: "breakout" }, { id: "carry", needs: { perp: true } }, { id: "basis", needs: { spot: true } }, { id: "hedge" },
    ]);
    await engine.createDemoOwner();
    const owner = (action: object) => post("/owner/actions", action);
    const deployed = await (await owner({ kind: "deploy", strategyKind: "basis" })).json();
    const mandateId = parseContractId(deployed.mandateId);
    const change = (strategyKind: string) => post("/agent/strategy", { mandateId, strategyKind });
    expect(loadMandateConfig(repoRoot, mandateId)?.strategyKind).toBe("basis");
    expect((await change("constructor")).status).toBe(400);
    expect((await change("carry")).status).toBe(200);
    expect(engine.getState().strategies[0]?.strategyKind).toBe("carry");
    expect(listStoredMandateConfigs(repoRoot, "paper")[0]?.strategyKind).toBe("carry");
    await engine.startAgent(mandateId);
    expect((await change("trend")).status).toBe(409);
    await engine.stopAgent(mandateId);
    expect((await owner({ kind: "deposit", mandateId, amount: "200000000" })).status).toBe(200);
    expect((await owner({ kind: "set-mode", mandateId, to: "Normal" })).status).toBe(200);
    await engine.forceOpen(mandateId);
    expect((await change("breakout")).status).toBe(409);
    expect(loadMandateConfig(repoRoot, mandateId)?.strategyKind).toBe("carry");
    const legacy = await (await owner({ kind: "deploy", strategy: "trend-follower" })).json();
    const path = mandateConfigPath(repoRoot, legacy.mandateId);
    const record = JSON.parse(readFileSync(path, "utf8"));
    expect(record.strategyKind).toBe("trend");
    delete record.strategyKind;
    writeFileSync(path, JSON.stringify(record));
    expect(loadMandateConfig(repoRoot, legacy.mandateId)?.strategyKind).toBe("trend");
  } finally {
    server.close();
    await engine.shutdown();
    rmSync(repoRoot, { recursive: true, force: true });
  }
});
