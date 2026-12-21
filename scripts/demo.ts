import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "..");

function parseArgs(argv: readonly string[]): {
  mode: "paper" | "live";
  agentPort: number;
  webPort: number;
} {
  let mode: "paper" | "live" = "paper";
  let agentPort = Number.parseInt(process.env.AGENT_PORT ?? "4310", 10);
  let webPort = Number.parseInt(process.env.WEB_PORT ?? "5173", 10);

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
    } else if (arg === "--agent-port") {
      agentPort = Number.parseInt(argv[i + 1] ?? "", 10);
      i += 1;
    } else if (arg === "--web-port") {
      webPort = Number.parseInt(argv[i + 1] ?? "", 10);
      i += 1;
    }
  }

  return { mode, agentPort, webPort };
}

async function waitForHealth(url: string, proc: ChildProcess, timeoutMs = 45_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (proc.exitCode !== null) {
      throw new Error(`Agent process exited early with code ${proc.exitCode}`);
    }
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // Not listening yet.
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`Timed out waiting for agent health at ${url}`);
}

async function main(): Promise<void> {
  const { mode, agentPort, webPort } = parseArgs(process.argv.slice(2));

  console.log("[demo] Building @redline/core...");
  execFileSync("pnpm", ["--filter", "@redline/core", "build"], {
    cwd: repoRoot,
    stdio: "inherit",
  });

  const children: ChildProcess[] = [];
  let shuttingDown = false;

  const cleanup = (exitCode = 0) => {
    if (shuttingDown) return;
    shuttingDown = true;
    for (const child of children) {
      if (child.exitCode === null) {
        child.kill("SIGTERM");
      }
    }
    setTimeout(() => {
      for (const child of children) {
        if (child.exitCode === null) {
          child.kill("SIGKILL");
        }
      }
      process.exit(exitCode);
    }, 1_500).unref();
  };

  process.once("SIGINT", () => cleanup(0));
  process.once("SIGTERM", () => cleanup(0));

  const agentUrl = `http://127.0.0.1:${agentPort}`;
  const webUrl = `http://localhost:${webPort}`;

  console.log(`[demo] Starting @redline/agent (--mode ${mode}) on ${agentUrl}...`);
  const agentProc = spawn(
    "pnpm",
    ["--filter", "@redline/agent", "start", "--", "--mode", mode, "--port", String(agentPort)],
    {
      cwd: repoRoot,
      env: { ...process.env, AGENT_PORT: String(agentPort) },
      stdio: "inherit",
    },
  );
  children.push(agentProc);

  agentProc.once("exit", (code) => {
    if (!shuttingDown) {
      console.error(`[demo] Agent exited unexpectedly (code=${code ?? "null"}). Stopping web...`);
      cleanup(code ?? 1);
    }
  });

  await waitForHealth(`${agentUrl}/api/health`, agentProc);

  console.log(`[demo] Starting @redline/web on ${webUrl}...`);
  const webProc = spawn(
    "pnpm",
    ["--filter", "@redline/web", "dev", "--", "--port", String(webPort), "--strictPort"],
    {
      cwd: repoRoot,
      env: {
        ...process.env,
        WEB_PORT: String(webPort),
        VITE_AGENT_URL: agentUrl,
      },
      stdio: "inherit",
    },
  );
  children.push(webProc);

  webProc.once("exit", (code) => {
    if (!shuttingDown) {
      console.error(`[demo] Web exited unexpectedly (code=${code ?? "null"}). Stopping agent...`);
      cleanup(code ?? 1);
    }
  });

  console.log(`\n[demo] Redline console ready (${mode} mode):`);
  console.log(`  Web UI:    ${webUrl}`);
  console.log(`  Agent API: ${agentUrl}\n`);
}

main().catch((err) => {
  console.error(`[demo] fatal: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
