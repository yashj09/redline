import { once } from "node:events";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { request as httpRequest, type IncomingHttpHeaders } from "node:http";
import { join } from "node:path";
import { parseCoinbaseSpot, parseUnixSeconds } from "@redline/core";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { AgentEngine } from "./engine.js";
import { createAgentHttpServer } from "./server.js";

interface RawHttpResult {
  readonly status: number;
  readonly headers: IncomingHttpHeaders;
  readonly body: string;
}

function sendRawRequest(
  port: number,
  opts: {
    readonly method: string;
    readonly path: string;
    readonly headers?: Record<string, string>;
    readonly body?: string;
  },
): Promise<RawHttpResult> {
  return new Promise((resolve, reject) => {
    const headers: Record<string, string> = { ...opts.headers };
    if (opts.body !== undefined && headers["content-length"] === undefined) {
      headers["content-length"] = String(Buffer.byteLength(opts.body));
    }
    const req = httpRequest(
      {
        host: "127.0.0.1",
        port,
        method: opts.method,
        path: opts.path,
        headers,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
        res.on("end", () => {
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString("utf8"),
          });
        });
      },
    );
    req.on("error", reject);
    if (opts.body !== undefined) req.write(opts.body);
    req.end();
  });
}

describe("agent HTTP server origin, host, and content-type lock", () => {
  let repoRoot: string;
  let engine: AgentEngine;
  let port: number;
  let closeServer: () => Promise<void>;

  beforeAll(async () => {
    repoRoot = mkdtempSync(join(process.cwd(), ".server-lock-test-"));
    mkdirSync(join(repoRoot, "deployments"));
    copyFileSync("deployments/testnet.json", join(repoRoot, "deployments/testnet.json"));
    engine = new AgentEngine({ repoRoot, runMode: "paper" });
    vi.spyOn(engine.priceSource, "subscribe")
      .mockReturnValue(() => {})
      .mockImplementationOnce((feed, notify) => {
        notify(parseCoinbaseSpot({ data: { amount: "0.12" } }, feed, parseUnixSeconds(1_798_000_000)));
        return () => {};
      });
    await engine.init();
    const server = createAgentHttpServer(engine);
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("Missing server port");
    port = addr.port;
    closeServer = () => new Promise<void>((resolve) => server.close(() => resolve()));
  });

  afterAll(async () => {
    await closeServer();
    await engine.shutdown();
    rmSync(repoRoot, { recursive: true, force: true });
  });

  it("rejects non-loopback or non-http Origin headers with 403 and emits no CORS headers", async () => {
    for (const origin of [
      "https://evil.example",
      "http://evil.example:5173",
      "https://localhost:5173",
      "null",
      "http://localhost.evil.example:5173",
    ]) {
      const res = await sendRawRequest(port, {
        method: "POST",
        path: "/api/demo/owner",
        headers: {
          host: `127.0.0.1:${port}`,
          origin,
          "content-type": "application/json",
        },
        body: "{}",
      });
      expect(res.status, `origin=${origin}`).toBe(403);
      expect(res.headers["access-control-allow-origin"]).toBeUndefined();
    }
  });

  it("rejects non-loopback Host headers (DNS rebinding) with 403", async () => {
    for (const host of ["evil.example:4310", "192.168.1.5:4310", "localhost.evil.example"]) {
      const res = await sendRawRequest(port, {
        method: "GET",
        path: "/api/state",
        headers: { host },
      });
      expect(res.status, `host=${host}`).toBe(403);
      expect(res.headers["access-control-allow-origin"]).toBeUndefined();
    }
  });

  it("rejects POST requests with a body whose Content-Type is not application/json with 415", async () => {
    const textPlain = await sendRawRequest(port, {
      method: "POST",
      path: "/api/scenario",
      headers: {
        host: `127.0.0.1:${port}`,
        "content-type": "text/plain",
      },
      body: JSON.stringify({ name: "crash" }),
    });
    expect(textPlain.status).toBe(415);
    expect(textPlain.headers["access-control-allow-origin"]).toBeUndefined();

    const missingType = await sendRawRequest(port, {
      method: "POST",
      path: "/api/scenario",
      headers: { host: `127.0.0.1:${port}` },
      body: JSON.stringify({ name: "crash" }),
    });
    expect(missingType.status).toBe(415);
  });

  it("allows normal loopback requests without Origin and sends no CORS headers", async () => {
    const getRes = await sendRawRequest(port, {
      method: "GET",
      path: "/api/state",
      headers: { host: `127.0.0.1:${port}` },
    });
    expect(getRes.status).toBe(200);
    expect(getRes.headers["access-control-allow-origin"]).toBeUndefined();

    const postRes = await sendRawRequest(port, {
      method: "POST",
      path: "/api/scenario",
      headers: {
        host: `127.0.0.1:${port}`,
        "content-type": "application/json; charset=utf-8",
      },
      body: JSON.stringify({ name: null }),
    });
    expect(postRes.status).toBe(200);
    expect(postRes.headers["access-control-allow-origin"]).toBeUndefined();

    const optionsRes = await sendRawRequest(port, {
      method: "OPTIONS",
      path: "/api/state",
      headers: { host: `127.0.0.1:${port}` },
    });
    expect(optionsRes.status).toBe(404);
    expect(optionsRes.headers["access-control-allow-origin"]).toBeUndefined();
  });

  it("allows loopback http Origin headers including SSE /api/events without CORS headers", async () => {
    for (const origin of [
      "http://localhost:5173",
      "http://127.0.0.1:5173",
      "http://[::1]:5173",
    ]) {
      const res = await sendRawRequest(port, {
        method: "POST",
        path: "/api/demo/owner",
        headers: {
          host: `127.0.0.1:${port}`,
          origin,
          "content-type": "application/json",
        },
        body: "{}",
      });
      expect(res.status, `origin=${origin}`).toBe(200);
      expect(res.headers["access-control-allow-origin"]).toBeUndefined();
    }

    const sseResult = await new Promise<{ status: number; headers: IncomingHttpHeaders; firstChunk: string }>(
      (resolve, reject) => {
        const req = httpRequest(
          {
            host: "127.0.0.1",
            port,
            method: "GET",
            path: "/api/events",
            headers: {
              host: `127.0.0.1:${port}`,
              origin: "http://localhost:5173",
            },
          },
          (res) => {
            res.once("data", (chunk) => {
              const firstChunk = chunk.toString("utf8");
              req.destroy();
              resolve({ status: res.statusCode ?? 0, headers: res.headers, firstChunk });
            });
          },
        );
        req.on("error", (err) => {
          if ((err as NodeJS.ErrnoException).code !== "ECONNRESET") reject(err);
        });
        req.end();
      },
    );
    expect(sseResult.status).toBe(200);
    expect(sseResult.headers["access-control-allow-origin"]).toBeUndefined();
    expect(sseResult.firstChunk).toContain("event: state");
  });
});
