#!/usr/bin/env node
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Clock } from "@redline/core";
import { AgentEngine } from "./engine.js";
import { createAgentHttpServer } from "./server.js";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "../../..");

function parseArgs(argv: readonly string[]): { mode: "paper" | "live"; port: number } {
  let mode: "paper" | "live" = "paper";
  let port = Number.parseInt(process.env.AGENT_PORT ?? process.env.PORT ?? "4310", 10);

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--mode") {
      const val = argv[i + 1];
      if (val !== "paper" && val !== "live") {
        throw new Error(`--mode must be "paper" or "live", got "${val ?? ""}"`);
      }
      mode = val;
      i += 1;
    } else if (arg?.startsWith("--mode=")) {
      const val = arg.slice("--mode=".length);
      if (val !== "paper" && val !== "live") {
        throw new Error(`--mode must be "paper" or "live", got "${val}"`);
      }
      mode = val;
    } else if (arg === "--port") {
      port = Number.parseInt(argv[i + 1] ?? "", 10);
      i += 1;
    } else if (arg?.startsWith("--port=")) {
      port = Number.parseInt(arg.slice("--port=".length), 10);
    }
  }

  if (!Number.isSafeInteger(port) || port <= 0 || port > 65535) {
    throw new Error(`Invalid port: ${port}`);
  }
  return { mode, port };
}

async function main(): Promise<void> {
  const { mode, port } = parseArgs(process.argv.slice(2));
  const speed = process.env.REDLINE_CLOCK_SPEED?.trim();
  const engine = new AgentEngine({
    repoRoot,
    runMode: mode,
    ...(speed ? { clock: new Clock(Number(speed)) } : {}),
  });
  await engine.init();

  const server = createAgentHttpServer(engine);
  await new Promise<void>((resolveListen, rejectListen) => {
    server.once("error", rejectListen);
    server.listen(port, "127.0.0.1", () => resolveListen());
  });

  const meta = engine.getMeta();
  console.log(
    `[redline-agent] listening on http://127.0.0.1:${port} (mode=${mode}, speed=${engine.getState().clockSpeed}x, agent=${meta.agentAddress}, market=${meta.market})`,
  );

  const shutdown = async () => {
    console.log("\n[redline-agent] shutting down...");
    await engine.shutdown();
    server.close();
    process.exit(0);
  };
  process.once("SIGINT", () => void shutdown());
  process.once("SIGTERM", () => void shutdown());
}

main().catch((err) => {
  console.error(`[redline-agent] fatal: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
