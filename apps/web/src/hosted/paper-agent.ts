import "./globals";
import { AgentEngine } from "@redline/agent/engine";
import deploymentRecord from "../../../../deployments/testnet.json?raw";
import { createInPageAgent } from "./in-page-agent";
import { writeFileSync } from "./node/fs";

writeFileSync("/deployments/testnet.json", deploymentRecord);

async function startPaperAgent(): Promise<AgentEngine> {
  const engine = new AgentEngine({ repoRoot: "/", runMode: "paper", aiEnv: {} });
  await engine.init();
  return engine;
}

export const agent = createInPageAgent(startPaperAgent());
