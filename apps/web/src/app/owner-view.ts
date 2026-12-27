import type { ConsoleMeta, ConsoleState, ContractId, DecisionView, StrategyOption, TxRecord } from "../lib/wire";
import type { Candle } from "../market/candles";
import type { Accounts } from "./account";
import { EMPTY_LOG, type AgentLog } from "./log";
import { NO_ASK, type Answered, type Ask } from "./ask";
import { lastDraft } from "./kept";
import type { LogLine } from "./log-lines";
import type { Draft, Rules } from "./rules";
import type { SetupRun } from "./setup-run";

/** An agent's result at one moment, in agent seconds and dollars. */
export interface Sample {
  readonly at: number;
  readonly result: number;
}

export interface Feed {
  readonly state: ConsoleState | null;
  readonly meta: ConsoleMeta | null;
  readonly options: readonly StrategyOption[];
  readonly accounts: Accounts;
  /** What the current agent did. */
  readonly log: AgentLog;
  /** Its newest decision, even one to do nothing. */
  readonly latest: DecisionView | null;
  /** The same, line by line, with its check-ins and what the owner did. */
  readonly lines: readonly LogLine[];
  /** Its result since this page opened. */
  readonly samples: readonly Sample[];
  /** Every price the Agent has read, a minute to a candle. */
  readonly prices: readonly Candle[];
  readonly connected: boolean;
}

export const EMPTY_FEED: Feed = {
  state: null,
  meta: null,
  options: [],
  accounts: { open: [], current: null, owing: [], all: [] },
  log: EMPTY_LOG,
  latest: null,
  lines: [],
  samples: [],
  prices: [],
  connected: true,
};

/** Money that has left an account. */
export interface Payout {
  readonly id: ContractId;
  readonly amount: number;
  readonly by: "owner" | "passer-by";
  readonly fee: number;
  readonly sold: boolean;
  /** Dollars that stay with the agent. */
  readonly left: number;
  /** The account is closed for good. */
  readonly closed: boolean;
  /** What closing did to the account's loan. Null when it had none. */
  readonly loan: "repaid" | "open" | null;
  readonly tx: TxRecord;
}

/** Rules being changed, and the agent they belong to. */
export interface Edit {
  readonly id: ContractId;
  readonly rules: Rules;
}

export type Task =
  | "connect-demo" | "connect-wallet" | "demo"
  | "setup" | "save" | "again" | "stop" | "add" | "take"
  | "crash" | "rally" | "live-price" | "too-much" | "silence" | "passer-by"
  | "explain"
  | "recall" | "open-loan" | "close-loan" | "adopt-loan" | "refinance";

export interface Failed {
  readonly task: Task;
  readonly text: string;
  /** Nobody said how it ended, so it may have happened. */
  readonly unknown: boolean;
}

export interface OwnerView extends Feed {
  /** The page could not read the Agent at all. */
  readonly offline: string | null;
  readonly busy: Task | null;
  /** What a slow task is waiting for. */
  readonly waiting: string | null;
  /** Stays on screen until the owner acts again. */
  readonly failure: Failed | null;
  readonly draft: Draft;
  /** Null until the owner touches a rule. */
  readonly edit: Edit | null;
  readonly setup: SetupRun | null;
  readonly payout: Payout | null;
  readonly loanTx: TxRecord | null;
  /** The practice agent the page started by itself. */
  readonly demo: ContractId | null;
  /** What the visitor is asking the deployed contract, whatever their own agent does. */
  readonly ask: Ask;
  /** Every question it was asked, oldest first. */
  readonly asked: readonly Answered[];
  /** The visitor has watched an agent lock itself. */
  readonly crashedOnce: boolean;
}

/** What there is to show before the store has loaded. */
export const newView = (): OwnerView => ({
  ...EMPTY_FEED,
  offline: null,
  busy: null,
  waiting: null,
  failure: null,
  draft: lastDraft(),
  edit: null,
  setup: null,
  payout: null,
  loanTx: null,
  demo: null,
  ask: NO_ASK,
  asked: [],
  crashedOnce: false,
});
