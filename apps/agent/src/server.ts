import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import {
  MODES,
  parseAccountId,
  parseBps,
  parseContractId,
  parseStrategyKind,
  STRATEGIES,
  parseTokenAmount,
  stringifyWithBigInt,
  type Mode,
} from "@redline/core";
import {
  AiProviderError,
  DraftValidationError,
  MAX_DRAFT_PROMPT_CHARS,
} from "./ai/index.js";
import {
  AgentEngine,
  AiDisabledError,
  DecisionNotFoundError,
  LimitsValidationError,
  defaultLimitsForm,
  StrategyConflict,
} from "./engine.js";
import type { LimitsForm, OwnerAction } from "./types.js";

class HttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const LOOPBACK_HOSTNAMES = new Set(["127.0.0.1", "localhost", "[::1]"]);

function isLoopbackHostHeader(raw: string | undefined): boolean {
  if (!raw || /[\s/@?#\\]/.test(raw)) return false;
  try {
    const parsed = new URL(`http://${raw}`);
    return (
      LOOPBACK_HOSTNAMES.has(parsed.hostname.toLowerCase()) &&
      parsed.username === "" &&
      parsed.password === "" &&
      parsed.pathname === "/" &&
      parsed.search === "" &&
      parsed.hash === ""
    );
  } catch {
    return false;
  }
}

function isLoopbackHttpOrigin(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return (
      parsed.protocol === "http:" &&
      LOOPBACK_HOSTNAMES.has(parsed.hostname.toLowerCase()) &&
      parsed.origin === raw
    );
  } catch {
    return false;
  }
}

function isJsonContentType(raw: string | undefined): boolean {
  if (!raw) return false;
  const mediaType = raw.split(";")[0]?.trim().toLowerCase();
  return mediaType === "application/json";
}

export function enforceLocalOriginAndJson(req: IncomingMessage): void {
  const host = req.headers.host;
  if (typeof host !== "string" || !isLoopbackHostHeader(host)) {
    throw new HttpError(403, "Forbidden Host header");
  }

  const origin = req.headers.origin;
  if (origin !== undefined) {
    if (typeof origin !== "string" || !isLoopbackHttpOrigin(origin)) {
      throw new HttpError(403, "Forbidden Origin header");
    }
  }

  if ((req.method ?? "GET") === "POST") {
    const contentLength = req.headers["content-length"];
    const hasTransferEncoding = req.headers["transfer-encoding"] !== undefined;
    const hasBody =
      hasTransferEncoding ||
      (contentLength !== undefined && contentLength.trim() !== "" && contentLength.trim() !== "0");
    const contentType = req.headers["content-type"];
    if (hasBody && !isJsonContentType(contentType)) {
      throw new HttpError(415, "Unsupported Media Type: expected application/json");
    }
  }
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const payload = stringifyWithBigInt(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  res.end(payload);
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > 1_048_576) {
      throw new HttpError(413, "Request body too large");
    }
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (!raw) return {};
  if (!isJsonContentType(req.headers["content-type"])) {
    throw new HttpError(415, "Unsupported Media Type: expected application/json");
  }
  try {
    const parsed = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      throw new HttpError(400, "JSON body must be an object");
    }
    return parsed as Record<string, unknown>;
  } catch (err) {
    if (err instanceof HttpError) throw err;
    throw new HttpError(400, "Invalid JSON body");
  }
}

function parseModeField(raw: unknown): Mode {
  if (typeof raw !== "string" || !(MODES as readonly string[]).includes(raw)) {
    throw new HttpError(400, `Invalid mode: ${String(raw)}`);
  }
  return raw as Mode;
}

function parseLimitsFormBody(raw: unknown): LimitsForm {
  const defaults = defaultLimitsForm();
  if (!raw || typeof raw !== "object") return defaults;
  const obj = raw as Record<string, unknown>;
  return {
    maxOrderNotional:
      obj.maxOrderNotional !== undefined
        ? parseTokenAmount(obj.maxOrderNotional as string | number | bigint)
        : defaults.maxOrderNotional,
    maxPositionNotional:
      obj.maxPositionNotional !== undefined
        ? parseTokenAmount(obj.maxPositionNotional as string | number | bigint)
        : defaults.maxPositionNotional,
    maxLeverageBps:
      obj.maxLeverageBps !== undefined
        ? parseBps(Number(obj.maxLeverageBps))
        : defaults.maxLeverageBps,
    ...(obj.expiresAtLedger !== undefined
      ? { expiresAtLedger: Number(obj.expiresAtLedger) }
      : {
          expiresInLedgers:
            obj.expiresInLedgers !== undefined
              ? Number(obj.expiresInLedgers)
              : defaults.expiresInLedgers,
        }),
    heartbeatLedgers:
      obj.heartbeatLedgers !== undefined
        ? Number(obj.heartbeatLedgers)
        : defaults.heartbeatLedgers,
    unwindBounty:
      obj.unwindBounty !== undefined
        ? parseTokenAmount(obj.unwindBounty as string | number | bigint)
        : defaults.unwindBounty,
    maxDailyLoss:
      obj.maxDailyLoss !== undefined
        ? parseTokenAmount(obj.maxDailyLoss as string | number | bigint)
        : defaults.maxDailyLoss,
    maxDrawdownBps:
      obj.maxDrawdownBps !== undefined
        ? parseBps(Number(obj.maxDrawdownBps))
        : defaults.maxDrawdownBps,
    ...(typeof obj.includeLending === "boolean" ? { includeLending: obj.includeLending } : {}),
    ...(typeof obj.includeRefinancer === "boolean"
      ? { includeRefinancer: obj.includeRefinancer }
      : {}),
  };
}

function parseOwnerActionBody(body: Record<string, unknown>): OwnerAction {
  const kind = body.kind;
  switch (kind) {
    case "deploy":
      return {
        kind: "deploy",
        strategyKind: parseStrategyKind(body.strategyKind ??
          (body.strategy === "trend-follower" ? "trend" : body.strategy ?? "trend")),
        limits: parseLimitsFormBody(body.limits),
      };
    case "deposit":
      if (typeof body.mandateId !== "string" || body.amount === undefined) {
        throw new HttpError(400, "deposit requires mandateId and amount");
      }
      return {
        kind: "deposit",
        mandateId: parseContractId(body.mandateId),
        amount: parseTokenAmount(body.amount as string | number | bigint),
      };
    case "set-mode":
      if (typeof body.mandateId !== "string" || body.to === undefined) {
        throw new HttpError(400, "set-mode requires mandateId and to");
      }
      return {
        kind: "set-mode",
        mandateId: parseContractId(body.mandateId),
        to: parseModeField(body.to),
      };
    case "kill":
      if (typeof body.mandateId !== "string") {
        throw new HttpError(400, "kill requires mandateId");
      }
      return {
        kind: "kill",
        mandateId: parseContractId(body.mandateId),
      };
    case "open-loan":
      if (
        typeof body.mandateId !== "string" ||
        typeof body.pool !== "string" ||
        body.collateralAmount === undefined ||
        body.borrowAmount === undefined
      ) {
        throw new HttpError(400, "open-loan requires mandateId, pool, collateralAmount, and borrowAmount");
      }
      return {
        kind: "open-loan",
        mandateId: parseContractId(body.mandateId),
        pool: parseContractId(body.pool),
        collateralAmount: parseTokenAmount(body.collateralAmount as string | number | bigint),
        borrowAmount: parseTokenAmount(body.borrowAmount as string | number | bigint),
      };
    case "close-loan":
      if (typeof body.mandateId !== "string" || body.topUp === undefined) {
        throw new HttpError(400, "close-loan requires mandateId and topUp");
      }
      return {
        kind: "close-loan",
        mandateId: parseContractId(body.mandateId),
        topUp: parseTokenAmount(body.topUp as string | number | bigint),
      };
    case "recall-idle":
      if (typeof body.mandateId !== "string" || typeof body.pool !== "string") {
        throw new HttpError(400, "recall-idle requires mandateId and pool");
      }
      return {
        kind: "recall-idle",
        mandateId: parseContractId(body.mandateId),
        pool: parseContractId(body.pool),
        amount:
          body.amount === undefined || body.amount === "all"
            ? "all"
            : parseTokenAmount(body.amount as string | number | bigint),
      };
    case "adopt-loan":
      if (
        typeof body.mandateId !== "string" ||
        typeof body.fromPool !== "string" ||
        typeof body.toPool !== "string" ||
        body.debtLimit === undefined
      ) {
        throw new HttpError(400, "adopt-loan requires mandateId, fromPool, toPool, and debtLimit");
      }
      return {
        kind: "adopt-loan",
        mandateId: parseContractId(body.mandateId),
        fromPool: parseContractId(body.fromPool),
        toPool: parseContractId(body.toPool),
        debtLimit: parseTokenAmount(body.debtLimit as string | number | bigint),
      };
    default:
      throw new HttpError(400, `Unsupported OwnerAction kind: ${String(kind)}`);
  }
}

export function createAgentHttpServer(engine: AgentEngine): Server {
  return createServer(async (req, res) => {
    const method = req.method ?? "GET";
    const url = new URL(req.url ?? "/", "http://localhost");
    const path = url.pathname;

    try {
      enforceLocalOriginAndJson(req);

      if (method === "GET" && path === "/api/health") {
        sendJson(res, 200, { ok: true, runMode: engine.runMode });
        return;
      }

      if (method === "GET" && path === "/api/strategies") {
        sendJson(res, 200, Object.values(STRATEGIES).map(({ id, name, description, needs }) =>
          ({ id, name, description, needs })));
        return;
      }

      if (method === "GET" && path === "/api/state") {
        sendJson(res, 200, engine.getState());
        return;
      }

      if (method === "GET" && path === "/api/meta") {
        sendJson(res, 200, engine.getMeta());
        return;
      }

      if (method === "GET" && path === "/api/decisions") {
        const mandateParam = url.searchParams.get("mandate");
        const limitParam = url.searchParams.get("limit");
        const mandateId = mandateParam ? parseContractId(mandateParam) : undefined;
        const limit = limitParam ? Number.parseInt(limitParam, 10) : 100;
        sendJson(res, 200, engine.getDecisions(mandateId, Number.isFinite(limit) ? limit : 100));
        return;
      }

      if (method === "GET" && path === "/api/report/latest") {
        const report = await engine.getLatestSignedReport();
        if (!report) {
          sendJson(res, 404, { error: "No signed report available in this run mode" });
          return;
        }
        sendJson(res, 200, report);
        return;
      }

      if (method === "GET" && path === "/api/events") {
        res.writeHead(200, {
          "content-type": "text/event-stream; charset=utf-8",
          "cache-control": "no-cache, no-transform",
          connection: "keep-alive",
        });
        const writeEvent = (event: string, data: unknown) => {
          res.write(`event: ${event}\ndata: ${stringifyWithBigInt(data)}\n\n`);
        };
        writeEvent("state", engine.getState());
        const unsub = engine.subscribe((ev) => {
          writeEvent(ev.event, ev.data);
        });
        const keepalive = setInterval(() => {
          res.write(": ping\n\n");
        }, 15_000);
        req.on("close", () => {
          clearInterval(keepalive);
          unsub();
        });
        return;
      }

      if (method === "POST" && path === "/api/demo/owner") {
        const result = await engine.createDemoOwner();
        sendJson(res, 200, result);
        return;
      }

      if (method === "POST" && path === "/api/owner/connect") {
        const body = await readJsonBody(req);
        if (typeof body.address !== "string") {
          throw new HttpError(400, "address is required");
        }
        const owner = engine.connectWalletOwner(parseAccountId(body.address));
        sendJson(res, 200, { owner });
        return;
      }

      if (method === "POST" && path === "/api/owner/actions") {
        const body = await readJsonBody(req);
        const action = parseOwnerActionBody(body);
        const result = await engine.executeOwnerAction(action);
        sendJson(res, 200, result);
        return;
      }

      if (method === "POST" && path === "/api/owner/submit") {
        const body = await readJsonBody(req);
        if (typeof body.xdr !== "string" || body.xdr.length === 0) {
          throw new HttpError(400, "xdr is required");
        }
        const pendingActionId =
          typeof body.pendingActionId === "string" ? body.pendingActionId : undefined;
        const result = await engine.submitWalletSignedXdr(body.xdr, pendingActionId);
        sendJson(res, 200, result);
        return;
      }

      if (method === "POST" && path === "/api/agent/strategy") {
        const body = await readJsonBody(req);
        if (typeof body.mandateId !== "string") throw new HttpError(400, "mandateId is required");
        await engine.setStrategy(parseContractId(body.mandateId), parseStrategyKind(body.strategyKind));
        sendJson(res, 200, { ok: true, state: engine.getState() });
        return;
      }

      if (method === "POST" && path === "/api/agent/start") {
        const body = await readJsonBody(req);
        if (typeof body.mandateId !== "string") {
          throw new HttpError(400, "mandateId is required");
        }
        await engine.startAgent(parseContractId(body.mandateId));
        sendJson(res, 200, { ok: true, state: engine.getState() });
        return;
      }

      if (method === "POST" && path === "/api/agent/stop") {
        const body = await readJsonBody(req);
        if (typeof body.mandateId !== "string") {
          throw new HttpError(400, "mandateId is required");
        }
        await engine.stopAgent(parseContractId(body.mandateId));
        sendJson(res, 200, { ok: true, state: engine.getState() });
        return;
      }

      if (method === "POST" && path === "/api/agent/heartbeat") {
        const body = await readJsonBody(req);
        if (typeof body.sending !== "boolean") {
          throw new HttpError(400, "sending (boolean) is required");
        }
        const mandateId =
          typeof body.mandateId === "string" ? parseContractId(body.mandateId) : undefined;
        engine.setHeartbeatSending(body.sending, mandateId);
        sendJson(res, 200, { ok: true, sending: body.sending, state: engine.getState() });
        return;
      }

      if (method === "POST" && path === "/api/scenario") {
        const body = await readJsonBody(req);
        const rawName = body.name;
        if (rawName !== null && rawName !== undefined && typeof rawName !== "string") {
          throw new HttpError(400, "name must be a string or null");
        }
        const name = rawName === undefined || rawName === "" ? null : rawName;
        const feed = engine.setScenario(name);
        sendJson(res, 200, { ok: true, scenario: name, feed });
        return;
      }

      if (method === "GET" && path === "/api/lending/refinance-plan") {
        const mandateParam = url.searchParams.get("mandate");
        if (!mandateParam) {
          throw new HttpError(400, "mandate query param is required");
        }
        const toPoolParam = url.searchParams.get("toPool");
        const plan = await engine.getRefinancePlan(
          parseContractId(mandateParam),
          toPoolParam ? parseContractId(toPoolParam) : undefined,
        );
        sendJson(res, 200, plan);
        return;
      }

      if (method === "GET" && path === "/api/lending/adopt-plan") {
        const mandateParam = url.searchParams.get("mandate");
        if (!mandateParam) {
          throw new HttpError(400, "mandate query param is required");
        }
        const plan = await engine.getAdoptPlan(parseContractId(mandateParam));
        sendJson(res, 200, plan);
        return;
      }

      if (method === "POST" && path === "/api/agent/refinance") {
        const body = await readJsonBody(req);
        if (typeof body.mandateId !== "string") {
          throw new HttpError(400, "mandateId is required");
        }
        const toPool = typeof body.toPool === "string" ? parseContractId(body.toPool) : undefined;
        const receiver =
          typeof body.receiver === "string" ? parseContractId(body.receiver) : undefined;
        const result = await engine.refinanceLoan(parseContractId(body.mandateId), toPool, receiver);
        sendJson(res, 200, result);
        return;
      }

      if (method === "POST" && path === "/api/agent/force-open") {
        const body = await readJsonBody(req);
        if (typeof body.mandateId !== "string") {
          throw new HttpError(400, "mandateId is required");
        }
        const result = await engine.forceOpen(parseContractId(body.mandateId));
        sendJson(res, 200, result);
        return;
      }

      if (method === "POST" && path === "/api/ai/draft") {
        const body = await readJsonBody(req);
        if (typeof body.prompt !== "string") {
          throw new HttpError(400, "prompt (string) is required");
        }
        const trimmed = body.prompt.trim();
        if (trimmed.length === 0) {
          throw new HttpError(400, "prompt cannot be empty");
        }
        if (trimmed.length > MAX_DRAFT_PROMPT_CHARS) {
          throw new HttpError(400, `prompt exceeds ${MAX_DRAFT_PROMPT_CHARS} characters`);
        }
        const draft = await engine.draftLimits(trimmed);
        sendJson(res, 200, draft);
        return;
      }

      if (method === "POST" && path === "/api/decisions/explain") {
        const body = await readJsonBody(req);
        if (typeof body.mandateId !== "string" || typeof body.decisionId !== "string") {
          throw new HttpError(400, "mandateId and decisionId are required");
        }
        const result = await engine.explainDecisionNow(
          parseContractId(body.mandateId),
          body.decisionId,
        );
        sendJson(res, 200, result);
        return;
      }

      if (method === "POST" && path === "/api/unwind/stranger") {
        const body = await readJsonBody(req);
        if (typeof body.mandateId !== "string") {
          throw new HttpError(400, "mandateId is required");
        }
        const result = await engine.unwindAsStranger(parseContractId(body.mandateId));
        sendJson(res, 200, result);
        return;
      }

      sendJson(res, 404, { error: `Not found: ${method} ${path}` });
    } catch (err) {
      if (err instanceof DraftValidationError) {
        sendJson(res, 422, { error: err.message, errors: err.errors });
        return;
      }
      const status =
        err instanceof AiDisabledError
          ? 503
          : err instanceof DecisionNotFoundError
            ? 404
            : err instanceof AiProviderError
              ? (err.status === 504 ? 504 : 502)
              : err instanceof LimitsValidationError
                ? 400
                : err instanceof StrategyConflict
                  ? 409
                  : err instanceof HttpError
                    ? err.status
                    : err instanceof TypeError || err instanceof RangeError
                      ? 400
                      : 500;
      const message = err instanceof Error ? err.message : String(err);
      if (status >= 500 && !(err instanceof AiDisabledError)) {
        console.error(`[agent] ${method} ${path} failed:`, err);
      }
      sendJson(res, status, { error: message });
    }
  });
}
