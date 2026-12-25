import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "..");

const SHUTDOWN_GRACE_MS = 5_000;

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
    if (proc.exitCode !== null || proc.signalCode !== null) {
      throw new Error(`Agent process exited early (code=${proc.exitCode ?? "null"}, signal=${proc.signalCode ?? "null"})`);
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

const children: ChildProcess[] = [];
let shuttingDown = false;

/** Signal a child's process group; false once no process in it is left. Windows has no groups. */
function signalGroup(child: ChildProcess, signal: NodeJS.Signals | 0): boolean {
  if (!child.pid) return false;
  if (process.platform === "win32") return child.exitCode === null && child.kill(signal);
  try {
    process.kill(-child.pid, signal);
    return true;
  } catch {
    return false;
  }
}

async function shutdown(exitCode: number): Promise<never> {
  if (!shuttingDown) {
    shuttingDown = true;
    for (const child of children) signalGroup(child, "SIGTERM");
    const deadline = Date.now() + SHUTDOWN_GRACE_MS;
    while (Date.now() < deadline && children.some((child) => signalGroup(child, 0))) {
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  for (const child of children) signalGroup(child, "SIGKILL");
  process.exit(exitCode);
}

function trackChild(child: ChildProcess, name: string): void {
  children.push(child);
  child.once("exit", (code) => {
    if (shuttingDown) return;
    console.error(`[demo] ${name} exited unexpectedly (code=${code ?? "null"}). Stopping...`);
    void shutdown(code ?? 1);
  });
}

async function main(): Promise<void> {
  const { mode, agentPort, webPort } = parseArgs(process.argv.slice(2));

  console.log("[demo] Building @redline/core...");
  execFileSync("pnpm", ["--filter", "@redline/core", "build"], {
    cwd: repoRoot,
    stdio: "inherit",
  });

  // A second signal skips the grace period.
  process.on("SIGINT", () => void shutdown(0));
  process.on("SIGTERM", () => void shutdown(0));

  const agentUrl = `http://127.0.0.1:${agentPort}`;
  const webUrl = `http://localhost:${webPort}`;
  const detached = process.platform !== "win32";

  console.log(`[demo] Starting @redline/agent (--mode ${mode}) on ${agentUrl}...`);
  const agentProc = spawn(
    "pnpm",
    ["--filter", "@redline/agent", "start", "--", "--mode", mode, "--port", String(agentPort)],
    {
      cwd: repoRoot,
      env: { ...process.env, AGENT_PORT: String(agentPort) },
      stdio: ["ignore", "inherit", "inherit"],
      detached,
    },
  );
  trackChild(agentProc, "Agent");

  await waitForHealth(`${agentUrl}/api/health`, agentProc);
  if (shuttingDown) return;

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
      stdio: ["ignore", "inherit", "inherit"],
      detached,
    },
  );
  trackChild(webProc, "Web");

  console.log(`\n[demo] Redline console ready (${mode} mode):`);
  console.log(`  Web UI:    ${webUrl}`);
  console.log(`  Agent API: ${agentUrl}\n`);
}

main().catch((err) => {
  if (shuttingDown) return;
  console.error(`[demo] fatal: ${err instanceof Error ? err.message : String(err)}`);
  void shutdown(1);
});
