import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { stringifyWithBigInt } from "@redline/core";
import type { AgentEngine } from "./engine.js";
import { HttpError, errorReply, handleApiRequest, parseJsonObject } from "./router.js";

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
  return parseJsonObject(raw);
}

export function createAgentHttpServer(engine: AgentEngine): Server {
  return createServer(async (req, res) => {
    const method = req.method ?? "GET";
    const url = new URL(req.url ?? "/", "http://localhost");
    const path = url.pathname;

    try {
      enforceLocalOriginAndJson(req);
    } catch (err) {
      const { status, body } = errorReply(err, `${method} ${path}`);
      sendJson(res, status, body);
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

    const { status, body } = await handleApiRequest(engine, {
      method,
      path,
      query: url.searchParams,
      readBody: () => readJsonBody(req),
    });
    sendJson(res, status, body);
  });
}
