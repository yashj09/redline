import { AgentPanel } from "./agent-panel";
import { LogPanel } from "./log-panel";
import { PositionPanel } from "./position-panel";
import { RiskPanel } from "./risk-panel";

/** The panels that are empty until an agent runs, so the first paint does not wait for their code. */
export const Rules = () => (
  <>
    <RiskPanel />
    <AgentPanel />
  </>
);

export const Below = () => (
  <>
    <PositionPanel />
    <LogPanel />
  </>
);
