import { once } from "node:events";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { join } from "node:path";
import { parseCoinbaseSpot, parseContractId, parseUnixSeconds } from "@redline/core";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { AgentEngine } from "../engine.js";
import { createAgentHttpServer } from "../server.js";
import {
  DEFAULT_ANTHROPIC_MODEL,
  createAnthropicModel,
  createOpenAiCompatibleModel,
  resolveAi,
  validateLimitsForm,
} from "./index.js";

const STELLAR_SECRET_OR_ADDR_RE = /\b[GCS][A-Z2-7]{55}\b/;
const HEX_64_RE = /\b[0-9a-f]{64}\b/i;

interface CapturedRequest {
  readonly method: string;
  readonly url: string;
  readonly headers: IncomingMessage["headers"];
  readonly body: Record<string, unknown>;
}

async function startMockProviderServer(
  handler: (req: CapturedRequest, res: ServerResponse, callIndex: number) => void,
): Promise<{ url: string; requests: CapturedRequest[]; close: () => Promise<void> }> {
  const requests: CapturedRequest[] = [];
  const server: Server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    const raw = Buffer.concat(chunks).toString("utf8");
    const body = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
    const captured: CapturedRequest = {
      method: req.method ?? "POST",
      url: req.url ?? "/",
      headers: req.headers,
      body,
    };
    const idx = requests.length;
    requests.push(captured);
    handler(captured, res, idx);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("Failed to bind mock provider server");
  return {
    url: `http://127.0.0.1:${addr.port}`,
    requests,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
      }),
  };
}

function anthropicMessageResponse(
  payload: Record<string, unknown>,
  stopReason = "end_turn",
): Record<string, unknown> {
  return {
    id: "msg_mock_01",
    type: "message",
    role: "assistant",
    model: DEFAULT_ANTHROPIC_MODEL,
    content: [{ type: "text", text: JSON.stringify(payload) }],
    stop_reason: stopReason,
    stop_sequence: null,
    usage: { input_tokens: 100, output_tokens: 80 },
  };
}

function openAiChatResponse(
  payload: Record<string, unknown>,
  finishReason = "stop",
): Record<string, unknown> {
  return {
    id: "chatcmpl_mock_01",
    object: "chat.completion",
    created: 1_798_000_000,
    model: "mock-model",
    choices: [
      {
        index: 0,
        message: { role: "assistant", content: JSON.stringify(payload) },
        finish_reason: finishReason,
      },
    ],
  };
}

async function createPaperTestApp(aiEnv: NodeJS.ProcessEnv) {
  const repoRoot = mkdtempSync(join(process.cwd(), ".ai-test-"));
  mkdirSync(join(repoRoot, "deployments"));
  copyFileSync("deployments/testnet.json", join(repoRoot, "deployments/testnet.json"));

  const engine = new AgentEngine({ repoRoot, runMode: "paper", aiEnv });
  vi.spyOn(engine.priceSource, "subscribe")
    .mockReturnValue(() => {})
    .mockImplementationOnce((feed, notify) => {
      notify(parseCoinbaseSpot({ data: { amount: "0.12" } }, feed, parseUnixSeconds(1_798_000_000)));
      return () => {};
    });

  const server = createAgentHttpServer(engine);
  await engine.init();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("Missing test server port");
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  return {
    engine,
    baseUrl,
    cleanup: async () => {
      server.close();
      await engine.shutdown();
      rmSync(repoRoot, { recursive: true, force: true });
    },
  };
}

function assertNoSensitiveMaterial(text: string): void {
  expect(text).not.toMatch(STELLAR_SECRET_OR_ADDR_RE);
  expect(text).not.toMatch(HEX_64_RE);
}

describe("resolveAi and provider configuration", () => {
  it("stays off when REDLINE_AI_PROVIDER is unset even if ANTHROPIC_API_KEY is present", () => {
    const res = resolveAi({ ANTHROPIC_API_KEY: "sk-ant-ambient-ignored" });
    expect(res.kind).toBe("off");
  });

  it("handles missing or invalid provider configuration without crashing", () => {
    expect(resolveAi({ REDLINE_AI_PROVIDER: "unknown-provider" }).kind).toBe("off");
    expect(resolveAi({ REDLINE_AI_PROVIDER: "openai-compatible" }).kind).toBe("off");
    expect(
      resolveAi({ REDLINE_AI_PROVIDER: "openai-compatible", REDLINE_AI_MODEL: "gpt-test" }).kind,
    ).toBe("off");
    expect(resolveAi({ REDLINE_AI_PROVIDER: "local" }).kind).toBe("off");

    const anthropic = resolveAi({
      REDLINE_AI_PROVIDER: "anthropic",
      ANTHROPIC_API_KEY: "test-key",
    });
    expect(anthropic.kind).toBe("on");
    if (anthropic.kind === "on") {
      expect(anthropic.model.provider).toBe("anthropic");
      expect(anthropic.model.model).toBe("claude-opus-5-6");
    }

    const local = resolveAi({
      REDLINE_AI_PROVIDER: "local",
      REDLINE_AI_MODEL: "llama3.2",
    });
    expect(local.kind).toBe("on");
    if (local.kind === "on") {
      expect(local.model.provider).toBe("local");
      expect(local.model.model).toBe("llama3.2");
    }
  });
});

describe("Anthropic and OpenAI-compatible HTTP adapters", () => {
  it("sends exact beta headers, fallbacks, effort, schema, and rejects disallowed params and non-end_turn stops", async () => {
    const mock = await startMockProviderServer((_req, res, idx) => {
      res.writeHead(200, { "content-type": "application/json" });
      if (idx === 0) {
        res.end(JSON.stringify(anthropicMessageResponse({ ok: true }, "end_turn")));
        return;
      }
      if (idx === 1) {
        res.end(JSON.stringify(anthropicMessageResponse({ ok: true }, "refusal")));
        return;
      }
      res.end(JSON.stringify(anthropicMessageResponse({ ok: true }, "max_tokens")));
    });

    try {
      const model = createAnthropicModel({
        baseURL: mock.url,
        apiKey: "test-anthropic-key",
      });
      const schema = z.object({ ok: z.boolean() });

      const out = await model.generate({
        system: "Return ok",
        prompt: "Say ok",
        schema,
        schemaName: "ok_check",
        effort: "low",
        signal: AbortSignal.timeout(5_000),
      });
      expect(out).toEqual({ ok: true });

      const req0 = mock.requests[0]!;
      expect(req0.url).toContain("/v1/messages");
      expect(String(req0.headers["anthropic-beta"] ?? "")).toContain(
        "server-side-fallback-2026-07-01",
      );
      expect(req0.body.model).toBe("claude-opus-5-6");
      expect(req0.body.max_tokens).toBe(16_000);
      expect(req0.body.fallbacks).toBe("default");
      expect(req0.body.output_config).toMatchObject({
        effort: "low",
        format: { type: "json_schema" },
      });
      // Forbidden parameters for claude-opus-5-6 must be omitted.
      expect(req0.body.thinking).toBeUndefined();
      expect(req0.body.temperature).toBeUndefined();
      expect(req0.body.top_p).toBeUndefined();
      expect(req0.body.top_k).toBeUndefined();
      expect(req0.body.tool_choice).toBeUndefined();

      await expect(
        model.generate({
          system: "Return ok",
          prompt: "Refusal case",
          schema,
          schemaName: "ok_check",
          effort: "low",
          signal: AbortSignal.timeout(5_000),
        }),
      ).rejects.toThrow(/refusal/i);

      await expect(
        model.generate({
          system: "Return ok",
          prompt: "Truncated case",
          schema,
          schemaName: "ok_check",
          effort: "low",
          signal: AbortSignal.timeout(5_000),
        }),
      ).rejects.toThrow(/max_tokens/i);
    } finally {
      await mock.close();
    }
  });

  it("retries once without response_format when an openai-compatible server returns 400", async () => {
    const mock = await startMockProviderServer((req, res, idx) => {
      if (idx === 0) {
        expect(req.body.response_format).toBeDefined();
        res.writeHead(400, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: { message: "response_format not supported" } }));
        return;
      }
      expect(req.body.response_format).toBeUndefined();
      const messages = req.body.messages as Array<{ role: string; content: string }>;
      expect(messages[0]?.content).toContain("JSON Schema");
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(openAiChatResponse({ answer: 42 })));
    });

    try {
      const model = createOpenAiCompatibleModel({
        provider: "local",
        model: "local-test-model",
        baseURL: `${mock.url}/v1`,
      });
      const result = await model.generate({
        system: "Answer",
        prompt: "What is the answer?",
        schema: z.object({ answer: z.number() }),
        schemaName: "answer_schema",
        effort: "low",
        signal: AbortSignal.timeout(5_000),
      });
      expect(result).toEqual({ answer: 42 });
      expect(mock.requests).toHaveLength(2);
    } finally {
      await mock.close();
    }
  });
});

describe("POST /api/ai/draft and deploy integration", () => {
  const PARTIAL_DRAFT = {
    strategyKind: "hedge",
    depositUsdc: 35,
    maxOrderUsdc: 60,
    maxPositionUsdc: 120,
    maxLeverageX: 3,
    expiresInLedgers: null,
    heartbeatLedgers: null,
    unwindBountyUsdc: null,
    maxDailyLossUsdc: 12,
    maxDrawdownPct: 10,
    includeLending: true,
    includeRefinancer: null,
    notes: ["Sized for XLM loan protection."],
  };

  it("drafts valid Limits through Anthropic SDK and deploys a Mandate with those exact Limits", async () => {
    const mock = await startMockProviderServer((_req, res) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(anthropicMessageResponse(PARTIAL_DRAFT)));
    });
    const app = await createPaperTestApp({
      REDLINE_AI_PROVIDER: "anthropic",
      REDLINE_AI_BASE_URL: mock.url,
      ANTHROPIC_API_KEY: "test-mock-key",
    });

    try {
      const meta = (await (await fetch(`${app.baseUrl}/api/meta`)).json()) as {
        ai: { enabled: boolean; provider?: string; model?: string };
      };
      expect(meta.ai).toEqual({
        enabled: true,
        provider: "anthropic",
        model: "claude-opus-5-6",
      });

      const draftRes = await fetch(`${app.baseUrl}/api/ai/draft`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          prompt: "Protect my XLM loan with 35 USDC deposit, 60 USDC max order, 120 USDC max position, 3x leverage, 12 USDC daily loss, 10% drawdown.",
        }),
      });
      expect(draftRes.status).toBe(200);
      const draft = (await draftRes.json()) as {
        strategyKind: string;
        limits: Record<string, unknown>;
        deposit: string;
        defaulted: string[];
        notes: string[];
        provider: string;
        model: string;
      };

      expect(draft.provider).toBe("anthropic");
      expect(draft.model).toBe("claude-opus-5-6");
      expect(draft.strategyKind).toBe("hedge");
      expect(draft.deposit).toBe("350000000");
      expect(draft.limits.maxOrderNotional).toBe("600000000");
      expect(draft.limits.maxPositionNotional).toBe("1200000000");
      expect(draft.limits.maxLeverageBps).toBe(30_000);
      expect(draft.limits.maxDailyLoss).toBe("120000000");
      expect(draft.limits.maxDrawdownBps).toBe(1_000);
      expect(draft.defaulted).toEqual(
        expect.arrayContaining(["expiresInLedgers", "heartbeatLedgers", "unwindBounty", "includeRefinancer"]),
      );
      expect(draft.notes).toEqual(["Sized for XLM loan protection."]);

      // Verify no Stellar addresses, keys, or hashes were sent to the provider.
      assertNoSensitiveMaterial(JSON.stringify(mock.requests[0]!.body));

      // Deploying that draft yields a Mandate with those exact Limits.
      await app.engine.createDemoOwner();
      const deployRes = await fetch(`${app.baseUrl}/api/owner/actions`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          kind: "deploy",
          strategyKind: draft.strategyKind,
          limits: draft.limits,
        }),
      });
      expect(deployRes.status).toBe(200);
      const deployed = (await deployRes.json()) as { mandateId: string };
      const mandate = app.engine.getMandate(parseContractId(deployed.mandateId));
      expect(mandate).toBeDefined();
      expect(mandate!.limits.maxOrderNotional).toBe(600_000_000n);
      expect(mandate!.limits.maxPositionNotional).toBe(1_200_000_000n);
      expect(mandate!.limits.maxLeverageBps).toBe(30_000);
      expect(mandate!.limits.loss.maxDailyLoss).toBe(120_000_000n);
      expect(mandate!.limits.loss.maxDrawdownBps).toBe(1_000);
    } finally {
      await app.cleanup();
      await mock.close();
    }
  });

  it("drafts valid Limits through openai-compatible adapter and deploys exact Limits", async () => {
    const mock = await startMockProviderServer((_req, res) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify(
          openAiChatResponse({
            ...PARTIAL_DRAFT,
            strategyKind: "trend",
            maxOrderUsdc: 15,
            maxPositionUsdc: 45,
            maxLeverageX: 4,
          }),
        ),
      );
    });
    const app = await createPaperTestApp({
      REDLINE_AI_PROVIDER: "openai-compatible",
      REDLINE_AI_MODEL: "mock-oai-model",
      REDLINE_AI_BASE_URL: `${mock.url}/v1`,
      REDLINE_AI_API_KEY: "test-oai-key",
    });

    try {
      const draftRes = await fetch(`${app.baseUrl}/api/ai/draft`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ prompt: "Conservative trend follower up to 45 USDC at 4x." }),
      });
      expect(draftRes.status).toBe(200);
      const draft = (await draftRes.json()) as {
        strategyKind: string;
        limits: Record<string, unknown>;
        provider: string;
        model: string;
      };
      expect(draft.provider).toBe("openai-compatible");
      expect(draft.model).toBe("mock-oai-model");
      assertNoSensitiveMaterial(JSON.stringify(mock.requests[0]!.body));

      await app.engine.createDemoOwner();
      const deployRes = await fetch(`${app.baseUrl}/api/owner/actions`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          kind: "deploy",
          strategyKind: draft.strategyKind,
          limits: draft.limits,
        }),
      });
      expect(deployRes.status).toBe(200);
      const deployed = (await deployRes.json()) as { mandateId: string };
      const mandate = app.engine.getMandate(parseContractId(deployed.mandateId));
      expect(mandate!.limits.maxOrderNotional).toBe(150_000_000n);
      expect(mandate!.limits.maxPositionNotional).toBe(450_000_000n);
      expect(mandate!.limits.maxLeverageBps).toBe(40_000);
    } finally {
      await app.cleanup();
      await mock.close();
    }
  });

  it("repairs an invalid draft once, and returns 422 if the repaired draft is still invalid", async () => {
    const INVALID_DRAFT = {
      ...PARTIAL_DRAFT,
      maxOrderUsdc: 200,
      maxPositionUsdc: 50, // invalid: maxOrder > maxPosition
      maxLeverageX: 80, // invalid: > 50x
    };

    // Case 1: invalid first, valid on repair -> 200 after 2 provider calls
    const repairSuccessMock = await startMockProviderServer((_req, res, idx) => {
      res.writeHead(200, { "content-type": "application/json" });
      if (idx === 0) {
        res.end(JSON.stringify(openAiChatResponse(INVALID_DRAFT)));
      } else {
        res.end(JSON.stringify(openAiChatResponse(PARTIAL_DRAFT)));
      }
    });
    const app1 = await createPaperTestApp({
      REDLINE_AI_PROVIDER: "openai-compatible",
      REDLINE_AI_MODEL: "mock-oai",
      REDLINE_AI_BASE_URL: `${repairSuccessMock.url}/v1`,
      REDLINE_AI_API_KEY: "test-key",
    });

    try {
      const res = await fetch(`${app1.baseUrl}/api/ai/draft`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ prompt: "Aggressive mandate" }),
      });
      expect(res.status).toBe(200);
      expect(repairSuccessMock.requests).toHaveLength(2);
    } finally {
      await app1.cleanup();
      await repairSuccessMock.close();
    }

    // Case 2: still invalid after repair -> 422 after 2 provider calls
    const repairFailMock = await startMockProviderServer((_req, res) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(openAiChatResponse(INVALID_DRAFT)));
    });
    const app2 = await createPaperTestApp({
      REDLINE_AI_PROVIDER: "openai-compatible",
      REDLINE_AI_MODEL: "mock-oai",
      REDLINE_AI_BASE_URL: `${repairFailMock.url}/v1`,
      REDLINE_AI_API_KEY: "test-key",
    });

    try {
      const res = await fetch(`${app2.baseUrl}/api/ai/draft`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ prompt: "Broken mandate" }),
      });
      expect(res.status).toBe(422);
      const body = (await res.json()) as { errors?: string[] };
      expect(body.errors?.length).toBeGreaterThan(0);
      expect(repairFailMock.requests).toHaveLength(2);
    } finally {
      await app2.cleanup();
      await repairFailMock.close();
    }
  });

  it("scrubs keys and addresses the Owner pastes, and reports any provider failure as 502", async () => {
    const mock = await startMockProviderServer((_req, res) => {
      res.writeHead(422, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: { message: "upstream says no" } }));
    });
    const app = await createPaperTestApp({
      REDLINE_AI_PROVIDER: "openai-compatible",
      REDLINE_AI_MODEL: "mock-oai",
      REDLINE_AI_BASE_URL: `${mock.url}/v1`,
      REDLINE_AI_API_KEY: "test-key",
    });
    try {
      const pasted = `S${"A".repeat(55)} and G${"B".repeat(55)}`;
      const res = await fetch(`${app.baseUrl}/api/ai/draft`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ prompt: `Max order 25 USDC for ${pasted}` }),
      });
      expect(res.status).toBe(502);
      expect(mock.requests).toHaveLength(1);
      expect(JSON.stringify(mock.requests[0]!.body)).toContain("Max order 25 USDC");
      assertNoSensitiveMaterial(JSON.stringify(mock.requests[0]!.body));
    } finally {
      await app.cleanup();
      await mock.close();
    }
  });

  it("returns 503 when AI is off while form deploy continues to work and validates limits", async () => {
    const app = await createPaperTestApp({
      ANTHROPIC_API_KEY: "sk-ant-ambient-must-not-enable",
    });

    try {
      const meta = (await (await fetch(`${app.baseUrl}/api/meta`)).json()) as {
        ai: { enabled: boolean; reason?: string };
      };
      expect(meta.ai.enabled).toBe(false);
      expect(meta.ai.reason).toBeTruthy();

      const draftRes = await fetch(`${app.baseUrl}/api/ai/draft`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ prompt: "Draft something" }),
      });
      expect(draftRes.status).toBe(503);

      await app.engine.createDemoOwner();
      // Valid form deploy works with AI off
      const okDeploy = await fetch(`${app.baseUrl}/api/owner/actions`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ kind: "deploy", strategyKind: "trend" }),
      });
      expect(okDeploy.status).toBe(200);

      // Invalid limits rejected by shared validateLimitsForm
      const badDeploy = await fetch(`${app.baseUrl}/api/owner/actions`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          kind: "deploy",
          strategyKind: "trend",
          limits: { maxOrderNotional: "500000000", maxPositionNotional: "100000000" },
        }),
      });
      expect(badDeploy.status).toBe(400);

      expect(
        validateLimitsForm({
          maxOrderNotional: 500_000_000n as never,
          maxPositionNotional: 100_000_000n as never,
          maxLeverageBps: 50_000 as never,
          expiresInLedgers: 100,
          heartbeatLedgers: 12,
          unwindBounty: 0n as never,
          maxDailyLoss: 10_000_000n as never,
          maxDrawdownBps: 500 as never,
        }).valid,
      ).toBe(false);
    } finally {
      await app.cleanup();
    }
  });
});
