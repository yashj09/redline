import { once } from "node:events";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type Server, type ServerResponse } from "node:http";
import { join } from "node:path";
import {
  JsonlDecisionSink,
  defaultDecisionsPath,
  explainDecision,
  parseCoinbaseSpot,
  parseContractId,
  parseFeedId,
  parseStrategyId,
  parseTokenAmount,
  parseTxHash,
  parseUnixSeconds,
  type Decision,
} from "@redline/core";
import { describe, expect, it, vi } from "vitest";
import { AgentEngine, type AgentEvent } from "../engine.js";
import { createAgentHttpServer } from "../server.js";
import { mandateExplanationsPath } from "../store.js";
import { ExplanationQueue, buildExplanationFactsPrompt } from "./explanations.js";
import type { ObjectModel } from "./types.js";

const STELLAR_KEY_OR_ADDR_RE = /\b[GCS][A-Z2-7]{55}\b/;
const HEX_64_RE = /\b[0-9a-f]{64}\b/i;

const MANDATE_ID = parseContractId("CCVHJS4CY7GR76WGSJRPBFWVKF4IQ33ANHR7CDBT5D4JBMANDZQA64GW");
const MARKET_ID = parseContractId("CAJ3A5JMM223OKDKEHWCKX43JHNPEMMWW5UHYIKZOW4SYEPWP5LKH5XP");
const FEED_ID = parseFeedId("000358cb12b1f5bbeca8b5b4666025a40b15520af1f82516ee2fb9a335055e9a");
const TX_HASH = parseTxHash("e".repeat(64));

function makeSampleDecision(id: string, kind: "hold" | "open" = "open"): Decision {
  const tick = parseCoinbaseSpot({ data: { amount: "0.1234" } }, FEED_ID, parseUnixSeconds(1_798_000_000));
  return {
    id,
    at: parseUnixSeconds(1_798_000_000),
    mandate: MANDATE_ID,
    strategy: parseStrategyId("trend-follower"),
    runMode: "paper",
    observation: {
      spot: null,
      perp: null,
      tick,
      positions: [],
      equity: parseTokenAmount(200_000_000n),
      mode: "Normal",
      loan: null,
    },
    intent:
      kind === "hold"
        ? { kind: "hold" }
        : {
            kind: "open",
            market: MARKET_ID,
            side: "long",
            notional: parseTokenAmount(100_000_000n),
            margin: parseTokenAmount(30_000_000n),
          },
    rationale: `EMA crossed on ${MARKET_ID} after tx ${TX_HASH}`,
    verdict: { kind: "allowed" },
    outcome:
      kind === "hold"
        ? { kind: "skipped" }
        : { kind: "simulated", fillPrice: tick.price },
  };
}

async function startMockOpenAiServer(
  handler: (body: Record<string, unknown>, res: ServerResponse, callIdx: number) => void,
): Promise<{ url: string; requests: Record<string, unknown>[]; close: () => Promise<void> }> {
  const requests: Record<string, unknown>[] = [];
  const server: Server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
    const body = chunks.length ? (JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>) : {};
    const idx = requests.length;
    requests.push(body);
    handler(body, res, idx);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("Failed to bind mock server");
  return {
    url: `http://127.0.0.1:${addr.port}/v1`,
    requests,
    close: () => new Promise<void>((r) => server.close(() => r())),
  };
}

function openAiExplanationJson(text: string): string {
  return JSON.stringify({
    id: "chatcmpl_exp",
    object: "chat.completion",
    created: 1_798_000_000,
    model: "mock-model",
    choices: [
      {
        index: 0,
        message: { role: "assistant", content: JSON.stringify({ explanation: text }) },
        finish_reason: "stop",
      },
    ],
  });
}

describe("Decision explanation queue, persistence, and non-blocking runner guarantees", () => {
  it("strips all Stellar addresses, keys, and tx hashes from prompts sent to the model", () => {
    const d = makeSampleDecision("d-sanitize", "open");
    const prompt = buildExplanationFactsPrompt(d, explainDecision(d));
    expect(prompt).not.toMatch(STELLAR_KEY_OR_ADDR_RE);
    expect(prompt).not.toMatch(HEX_64_RE);
    expect(prompt).toContain("$0.1234");
    expect(prompt).toContain("20.00 USDC");
    const truncated = buildExplanationFactsPrompt(
      { ...d, rationale: "supply 24.05 USDC to CCEBVD… or GC7LYZ...34D46D" },
      explainDecision(d),
    );
    expect(truncated).toContain("supply 24.05 USDC to [venue] or [venue]");
  });

  it("enforces concurrency 1 and drops oldest waiting items past 20", async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    const processed: string[] = [];
    const resolvers: Array<() => void> = [];

    const mockModel: ObjectModel = {
      provider: "local",
      model: "mock",
      async generate<T>() {
        inFlight += 1;
        if (inFlight > maxInFlight) maxInFlight = inFlight;
        await new Promise<void>((resolve) => {
          resolvers.push(resolve);
        });
        inFlight -= 1;
        return { explanation: "Rewritten." } as T;
      },
    };

    const queue = new ExplanationQueue({
      model: mockModel,
      maxWaiting: 20,
      onReady: (_m, id) => {
        processed.push(id);
      },
    });

    // Item 0 starts immediately in-flight; items 1..25 fill the 20-slot waiting queue, dropping 1..5.
    for (let i = 0; i < 26; i += 1) {
      queue.enqueue(makeSampleDecision(`d-${i}`));
    }
    expect(queue.waitingCount).toBe(20);
    expect(queue.dropped).toBe(5);

    // Drain all remaining items one by one.
    while (resolvers.length > 0 || processed.length < 21) {
      const next = resolvers.shift();
      if (next) next();
      await new Promise((r) => setTimeout(r, 2));
    }

    expect(maxInFlight).toBe(1);
    expect(processed[0]).toBe("d-0");
    // d-1..d-5 were dropped (oldest waiting); d-6..d-25 were kept.
    expect(processed).not.toContain("d-1");
    expect(processed).not.toContain("d-5");
    expect(processed).toContain("d-6");
    expect(processed).toContain("d-25");
    expect(processed).toHaveLength(21);
    queue.stop();
  });

  it("never blocks trading when AI is slow or failing, keeps template on failure, and rewrites on demand via POST /api/decisions/explain", async () => {
    let shouldFail = true;
    const mock = await startMockOpenAiServer((_body, res) => {
      if (shouldFail) {
        setTimeout(() => {
          res.writeHead(500, { "content-type": "application/json" });
          res.end(JSON.stringify({ error: { message: "provider down" } }));
        }, 120);
        return;
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(openAiExplanationJson("Opened a $10 long after the trend turned up."));
    });

    const repoRoot = mkdtempSync(join(process.cwd(), ".explain-test-"));
    mkdirSync(join(repoRoot, "deployments"));
    copyFileSync("deployments/testnet.json", join(repoRoot, "deployments/testnet.json"));

    const engine = new AgentEngine({
      repoRoot,
      runMode: "paper",
      aiEnv: {
        REDLINE_AI_PROVIDER: "openai-compatible",
        REDLINE_AI_MODEL: "mock-explain",
        REDLINE_AI_BASE_URL: mock.url,
        REDLINE_AI_API_KEY: "test-key",
      },
    });
    vi.spyOn(engine.priceSource, "subscribe")
      .mockReturnValue(() => {})
      .mockImplementationOnce((feed, notify) => {
        notify(parseCoinbaseSpot({ data: { amount: "0.12" } }, feed, parseUnixSeconds(1_798_000_000)));
        return () => {};
      });

    const events: AgentEvent[] = [];
    const unsub = engine.subscribe((ev) => events.push(ev));
    const server = createAgentHttpServer(engine);

    try {
      await engine.init();
      server.listen(0, "127.0.0.1");
      await once(server, "listening");
      const addr = server.address();
      if (!addr || typeof addr === "string") throw new Error("Missing port");
      const baseUrl = `http://127.0.0.1:${addr.port}`;

      await engine.createDemoOwner();
      const dep = (await (
        await fetch(`${baseUrl}/api/owner/actions`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ kind: "deploy", strategyKind: "trend" }),
        })
      ).json()) as { mandateId: string };
      const mandateId = parseContractId(dep.mandateId);

      // Seed a hold decision and a non-hold open decision into the mandate's decision log.
      const sink = new JsonlDecisionSink(defaultDecisionsPath(repoRoot, mandateId));
      const holdDec: Decision = { ...makeSampleDecision("d-hold-1", "hold"), mandate: mandateId };
      const openDec: Decision = { ...makeSampleDecision("d-open-1", "open"), mandate: mandateId };
      sink.append(holdDec);
      sink.append(openDec);

      // Simulate runner calling onDecision while provider is slow + failing: handleDecision must return synchronously!
      await fetch(`${baseUrl}/api/owner/actions`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ kind: "deposit", mandateId, amount: "200000000" }),
      });
      await fetch(`${baseUrl}/api/owner/actions`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ kind: "set-mode", mandateId, to: "Normal" }),
      });

      const t0 = Date.now();
      await engine.startAgent(mandateId);
      const startElapsed = Date.now() - t0;
      expect(startElapsed).toBeLessThan(100);
      await engine.stopAgent(mandateId);

      // Wait briefly for any failed background attempt, then verify template explanation is still intact.
      await new Promise((r) => setTimeout(r, 180));
      const decisionsBefore = (await (
        await fetch(`${baseUrl}/api/decisions?mandate=${mandateId}`)
      ).json()) as Array<{ id: string; explanation: { text: string; source: string } }>;
      const holdRow = decisionsBefore.find((d) => d.id === "d-hold-1");
      expect(holdRow?.explanation.source).toBe("template");
      expect(holdRow?.explanation.text).toBe(explainDecision(holdDec));

      // Now switch mock provider to succeed and call POST /api/decisions/explain on the hold decision!
      shouldFail = false;
      const explainRes = await fetch(`${baseUrl}/api/decisions/explain`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ mandateId, decisionId: "d-hold-1" }),
      });
      expect(explainRes.status).toBe(200);
      const explainBody = (await explainRes.json()) as {
        mandateId: string;
        decisionId: string;
        explanation: { text: string; source: string };
      };
      expect(explainBody.explanation).toEqual({
        text: "Opened a $10 long after the trend turned up.",
        source: "ai",
      });

      // Verify SSE explanation event was emitted.
      const sseExplain = events.find(
        (ev) => ev.event === "explanation" && ev.data.decisionId === "d-hold-1",
      );
      expect(sseExplain).toBeDefined();

      // Verify persistence in .local/agent/<id>/explanations.jsonl
      const expPath = mandateExplanationsPath(repoRoot, mandateId);
      expect(existsSync(expPath)).toBe(true);
      expect(readFileSync(expPath, "utf8")).toContain("d-hold-1");

      // Verify subsequent GET /api/decisions serves the persisted AI explanation.
      const decisionsAfter = (await (
        await fetch(`${baseUrl}/api/decisions?mandate=${mandateId}`)
      ).json()) as Array<{ id: string; explanation: { text: string; source: string } }>;
      expect(decisionsAfter.find((d) => d.id === "d-hold-1")?.explanation).toEqual({
        text: "Opened a $10 long after the trend turned up.",
        source: "ai",
      });

      // Verify no addresses/keys/hashes were sent in any explanation request to the model.
      for (const reqBody of mock.requests) {
        const serialized = JSON.stringify(reqBody);
        expect(serialized).not.toMatch(STELLAR_KEY_OR_ADDR_RE);
        expect(serialized).not.toMatch(HEX_64_RE);
      }
    } finally {
      unsub();
      server.close();
      await engine.shutdown();
      rmSync(repoRoot, { recursive: true, force: true });
      await mock.close();
    }
  });
});
