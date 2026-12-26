import {
  MODES,
  errorMessage,
  parseAccountId,
  parseBps,
  parseContractId,
  parseStrategyKind,
  STRATEGIES,
  parseTokenAmount,
  SimulationError,
  type Mode,
  type TokenAmount,
} from "@redline/core";
import {
  AiProviderError,
  DraftValidationError,
  MAX_DRAFT_PROMPT_CHARS,
} from "./ai/index.js";
import {
  AiDisabledError,
  DecisionNotFoundError,
  LimitsValidationError,
  defaultLimitsForm,
  StrategyConflict,
  type AgentEngine,
  type ForceOpenOrder,
} from "./engine.js";
import type { LimitChanges, LimitsForm, OwnerAction } from "./types.js";

export class HttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export interface ApiRequest {
  readonly method: string;
  readonly path: string;
  readonly query: URLSearchParams;
  readonly readBody: () => Promise<Record<string, unknown>>;
}

export interface ApiReply {
  readonly status: number;
  readonly body: unknown;
}

const reply = (status: number, body: unknown): ApiReply => ({ status, body });

export function parseJsonObject(raw: string): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new HttpError(400, "Invalid JSON body");
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new HttpError(400, "JSON body must be an object");
  }
  return parsed as Record<string, unknown>;
}

function parseModeField(raw: unknown): Mode {
  if (typeof raw !== "string" || !(MODES as readonly string[]).includes(raw)) {
    throw new HttpError(400, `Invalid mode: ${String(raw)}`);
  }
  return raw as Mode;
}

function parseAmountOrAll(raw: unknown): TokenAmount | "all" {
  return raw === "all" ? "all" : parseTokenAmount(raw as string | number | bigint);
}

function parseForceOpenOrder(body: Record<string, unknown>): ForceOpenOrder {
  const notional =
    body.notional === undefined
      ? undefined
      : parseTokenAmount(body.notional as string | number | bigint);
  const leverageBps = body.leverageBps === undefined ? undefined : parseBps(body.leverageBps as number);
  if (notional !== undefined && notional <= 0n) throw new HttpError(400, "notional must be positive");
  if (leverageBps === 0) throw new HttpError(400, "leverageBps must be positive");
  return { notional, leverageBps };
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

const LIMIT_CHANGE_PARSERS = {
  maxOrderNotional: parseTokenAmount,
  maxPositionNotional: parseTokenAmount,
  maxDailyLoss: parseTokenAmount,
  maxLeverageBps: (raw: string | number | bigint) => parseBps(Number(raw)),
  maxDrawdownBps: (raw: string | number | bigint) => parseBps(Number(raw)),
  expiresInLedgers: Number,
} satisfies { [K in keyof LimitChanges]-?: (raw: string | number | bigint) => LimitChanges[K] };

function parseLimitChanges(raw: unknown): LimitChanges {
  const given = Object.entries(raw && typeof raw === "object" ? raw : {});
  const unknown = given.map(([key]) => key).filter((key) => !(key in LIMIT_CHANGE_PARSERS));
  if (given.length === 0 || unknown.length > 0) {
    throw new HttpError(400, `set-limits can change ${Object.keys(LIMIT_CHANGE_PARSERS).join(", ")}`);
  }
  return Object.fromEntries(
    given.map(([key, value]) => [key, LIMIT_CHANGE_PARSERS[key as keyof LimitChanges](value)]),
  );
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
    case "withdraw":
      if (typeof body.mandateId !== "string" || body.amount === undefined) {
        throw new HttpError(400, "withdraw requires mandateId and amount");
      }
      return {
        kind: "withdraw",
        mandateId: parseContractId(body.mandateId),
        amount: parseAmountOrAll(body.amount),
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
    case "set-limits":
      if (typeof body.mandateId !== "string") {
        throw new HttpError(400, "set-limits requires mandateId and changes");
      }
      return {
        kind: "set-limits",
        mandateId: parseContractId(body.mandateId),
        changes: parseLimitChanges(body.changes),
      };
    case "kill":
    case "unwind":
      if (typeof body.mandateId !== "string") {
        throw new HttpError(400, `${kind} requires mandateId`);
      }
      return { kind, mandateId: parseContractId(body.mandateId) };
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
        amount: body.amount === undefined ? "all" : parseAmountOrAll(body.amount),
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

async function route(engine: AgentEngine, request: ApiRequest): Promise<ApiReply> {
  const { method, path } = request;

  if (method === "GET" && path === "/api/health") {
    return reply(200, { ok: true, runMode: engine.runMode });
  }

  if (method === "GET" && path === "/api/strategies") {
    return reply(200, Object.values(STRATEGIES).map(({ id, name, description, needs }) =>
      ({ id, name, description, needs })));
  }

  if (method === "GET" && path === "/api/state") {
    return reply(200, engine.getState());
  }

  if (method === "GET" && path === "/api/meta") {
    return reply(200, engine.getMeta());
  }

  if (method === "GET" && path === "/api/decisions") {
    const mandateParam = request.query.get("mandate");
    const limitParam = request.query.get("limit");
    const mandateId = mandateParam ? parseContractId(mandateParam) : undefined;
    const limit = limitParam ? Number.parseInt(limitParam, 10) : 100;
    const acted = request.query.get("acted") === "true";
    return reply(200, engine.getDecisions(mandateId, Number.isFinite(limit) ? limit : 100, acted));
  }

  if (method === "GET" && path === "/api/report/latest") {
    const report = await engine.getLatestSignedReport();
    if (!report) {
      return reply(404, { error: "No signed report available in this run mode" });
    }
    return reply(200, report);
  }

  if (method === "POST" && path === "/api/demo/owner") {
    const result = await engine.createDemoOwner();
    return reply(200, result);
  }

  if (method === "POST" && path === "/api/demo/start") {
    const mandateId = await engine.startDemo();
    return reply(200, { mandateId, state: engine.getState() });
  }

  if (method === "POST" && path === "/api/demo/kill-agent") {
    await engine.killDemoAgent();
    return reply(200, { ok: true, state: engine.getState() });
  }

  if (method === "POST" && path === "/api/owner/connect") {
    const body = await request.readBody();
    if (typeof body.address !== "string") {
      throw new HttpError(400, "address is required");
    }
    const owner = engine.connectWalletOwner(parseAccountId(body.address));
    return reply(200, { owner });
  }

  if (method === "POST" && path === "/api/owner/actions") {
    const body = await request.readBody();
    const action = parseOwnerActionBody(body);
    const result = await engine.executeOwnerAction(action);
    return reply(200, result);
  }

  if (method === "POST" && path === "/api/owner/submit") {
    const body = await request.readBody();
    if (typeof body.xdr !== "string" || body.xdr.length === 0) {
      throw new HttpError(400, "xdr is required");
    }
    const pendingActionId =
      typeof body.pendingActionId === "string" ? body.pendingActionId : undefined;
    const result = await engine.submitWalletSignedXdr(body.xdr, pendingActionId);
    return reply(200, result);
  }

  if (method === "POST" && path === "/api/agent/strategy") {
    const body = await request.readBody();
    if (typeof body.mandateId !== "string") throw new HttpError(400, "mandateId is required");
    await engine.setStrategy(parseContractId(body.mandateId), parseStrategyKind(body.strategyKind));
    return reply(200, { ok: true, state: engine.getState() });
  }

  if (method === "POST" && path === "/api/agent/start") {
    const body = await request.readBody();
    if (typeof body.mandateId !== "string") {
      throw new HttpError(400, "mandateId is required");
    }
    await engine.startAgent(parseContractId(body.mandateId));
    return reply(200, { ok: true, state: engine.getState() });
  }

  if (method === "POST" && path === "/api/agent/stop") {
    const body = await request.readBody();
    if (typeof body.mandateId !== "string") {
      throw new HttpError(400, "mandateId is required");
    }
    await engine.stopAgent(parseContractId(body.mandateId));
    return reply(200, { ok: true, state: engine.getState() });
  }

  if (method === "POST" && path === "/api/agent/heartbeat") {
    const body = await request.readBody();
    if (typeof body.sending !== "boolean") {
      throw new HttpError(400, "sending (boolean) is required");
    }
    const mandateId =
      typeof body.mandateId === "string" ? parseContractId(body.mandateId) : undefined;
    engine.setHeartbeatSending(body.sending, mandateId);
    return reply(200, { ok: true, sending: body.sending, state: engine.getState() });
  }

  if (method === "POST" && path === "/api/scenario") {
    const body = await request.readBody();
    const rawName = body.name;
    if (rawName !== null && rawName !== undefined && typeof rawName !== "string") {
      throw new HttpError(400, "name must be a string or null");
    }
    const name = rawName === undefined || rawName === "" ? null : rawName;
    const feed = engine.setScenario(name);
    return reply(200, { ok: true, scenario: name, feed });
  }

  if (method === "GET" && path === "/api/lending/refinance-plan") {
    const mandateParam = request.query.get("mandate");
    if (!mandateParam) {
      throw new HttpError(400, "mandate query param is required");
    }
    const toPoolParam = request.query.get("toPool");
    const plan = await engine.getRefinancePlan(
      parseContractId(mandateParam),
      toPoolParam ? parseContractId(toPoolParam) : undefined,
    );
    return reply(200, plan);
  }

  if (method === "GET" && path === "/api/lending/adopt-plan") {
    const mandateParam = request.query.get("mandate");
    if (!mandateParam) {
      throw new HttpError(400, "mandate query param is required");
    }
    const plan = await engine.getAdoptPlan(parseContractId(mandateParam));
    return reply(200, plan);
  }

  if (method === "POST" && path === "/api/agent/refinance") {
    const body = await request.readBody();
    if (typeof body.mandateId !== "string") {
      throw new HttpError(400, "mandateId is required");
    }
    const toPool = typeof body.toPool === "string" ? parseContractId(body.toPool) : undefined;
    const receiver =
      typeof body.receiver === "string" ? parseContractId(body.receiver) : undefined;
    const result = await engine.refinanceLoan(parseContractId(body.mandateId), toPool, receiver);
    return reply(200, result);
  }

  if (method === "POST" && path === "/api/agent/force-open") {
    const body = await request.readBody();
    if (typeof body.mandateId !== "string") {
      throw new HttpError(400, "mandateId is required");
    }
    const result = await engine.forceOpen(parseContractId(body.mandateId), parseForceOpenOrder(body));
    return reply(200, result);
  }

  if (method === "POST" && path === "/api/ai/draft") {
    const body = await request.readBody();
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
    return reply(200, draft);
  }

  if (method === "POST" && path === "/api/decisions/explain") {
    const body = await request.readBody();
    if (typeof body.mandateId !== "string" || typeof body.decisionId !== "string") {
      throw new HttpError(400, "mandateId and decisionId are required");
    }
    const result = await engine.explainDecisionNow(
      parseContractId(body.mandateId),
      body.decisionId,
    );
    return reply(200, result);
  }

  if (method === "POST" && path === "/api/unwind/stranger") {
    const body = await request.readBody();
    if (typeof body.mandateId !== "string") {
      throw new HttpError(400, "mandateId is required");
    }
    const result = await engine.unwindAsStranger(parseContractId(body.mandateId));
    return reply(200, result);
  }

  return reply(404, { error: `Not found: ${method} ${path}` });
}

/** A contract answered no. The message names the contract's error. */
function isRefusal(err: unknown): boolean {
  return err instanceof SimulationError && (err.contractErrorCode ?? err.tokenErrorCode) !== null;
}

export function errorReply(err: unknown, label: string): ApiReply {
  if (err instanceof DraftValidationError) {
    return reply(422, { error: err.message, errors: err.errors });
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
            : err instanceof StrategyConflict || isRefusal(err)
              ? 409
              : err instanceof HttpError
                ? err.status
                : err instanceof TypeError || err instanceof RangeError
                  ? 400
                  : 500;
  if (status >= 500 && !(err instanceof AiDisabledError)) {
    console.error(`[agent] ${label} failed:`, err);
  }
  return reply(status, { error: errorMessage(err) });
}

export async function handleApiRequest(engine: AgentEngine, request: ApiRequest): Promise<ApiReply> {
  try {
    return await route(engine, request);
  } catch (err) {
    return errorReply(err, `${request.method} ${request.path}`);
  }
}
