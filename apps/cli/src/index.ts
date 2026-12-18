#!/usr/bin/env node
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "../../..");

function deploymentPath(network: string): string {
  return resolve(repoRoot, "deployments", `${network}.json`);
}

function main(): void {
  const args = process.argv.slice(2);
  const cmd = args[0] ?? "deployments";

  if (cmd === "--help" || cmd === "-h" || cmd === "help") {
    console.log("Usage: redline [deployments [network]]");
    return;
  }

  if (cmd === "deployments") {
    const network = args[1] ?? "testnet";
    const file = deploymentPath(network);
    if (!existsSync(file)) {
      console.error(`Deployment record not found: ${file}`);
      process.exitCode = 1;
      return;
    }
    const raw = readFileSync(file, "utf8");
    const parsed = JSON.parse(raw);
    console.log(JSON.stringify(parsed, null, 2));
    return;
  }

  console.error(`Unknown command: ${cmd}`);
  console.error("Usage: redline [deployments [network]]");
  process.exitCode = 1;
}

main();
