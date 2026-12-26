import { fetchConsoleMeta, fetchConsoleState, fetchDecisions, fetchStrategies } from "@/lib/api";
import { openAgentEvents } from "@/lib/transport";
import {
  parseConsoleState,
  parseDecisionView,
  parseExplanationEvent,
  type ConsoleMeta,
  type ConsoleState,
  type ContractId,
  type DecisionView,
  type ExplanationEventView,
  type StrategyOption,
} from "@/lib/wire";
import { accountsOf, type Accounts } from "./account";
import { keepAgent, lastAgent } from "./kept";
import { append, EMPTY_LOG, explained, logOf, stoppedItself, type AgentLog } from "./agent-log";

const HISTORY_LIMIT = 500;

export interface Feed {
  readonly state: ConsoleState | null;
  readonly meta: ConsoleMeta | null;
  readonly options: readonly StrategyOption[];
  readonly accounts: Accounts;
  /** What the current agent did. */
  readonly log: AgentLog;
  readonly connected: boolean;
}

export const EMPTY_FEED: Feed = {
  state: null,
  meta: null,
  options: [],
  accounts: { open: [], shown: [], current: null, owing: [], all: [] },
  log: EMPTY_LOG,
  connected: true,
};

/** Keeps the Agent's state and decisions current from its event stream. */
export class AgentFeed {
  private feed = EMPTY_FEED;
  private chosen = lastAgent();
  private metaKey = "";
  private readonly logs = new Map<ContractId, AgentLog>();
  /** Decisions that arrive while an agent's older ones are still loading. */
  private readonly missed = new Map<ContractId, DecisionView[]>();

  constructor(private readonly onChange: (feed: Feed) => void) {
    const events = openAgentEvents();
    const on = <T>(name: string, parse: (raw: unknown) => T, use: (value: T) => void) =>
      events.addEventListener(name, (event) => use(parse(JSON.parse((event as MessageEvent<string>).data))));
    events.onopen = () => this.set({ connected: true });
    events.onerror = () => this.set({ connected: false });
    on("state", parseConsoleState, (state) => this.hear(state));
    on("explanation", parseExplanationEvent, (event) => this.explain(event));
    on("decision", parseDecisionView, (decision) => this.record(decision));
  }

  async load(): Promise<void> {
    const [state, options] = await Promise.all([fetchConsoleState(), fetchStrategies()]);
    this.set({ options });
    this.hear(state);
  }

  async refresh(): Promise<void> {
    this.hear(await fetchConsoleState());
  }

  /** Null picks one again: the agent that works with the most money. */
  choose(id: ContractId | null): void {
    this.chosen = id;
    this.derive();
  }

  explain({ mandateId, decisionId, explanation }: ExplanationEventView): void {
    const log = this.logs.get(mandateId);
    if (log) this.logs.set(mandateId, explained(log, decisionId, explanation));
    this.derive();
  }

  readMeta(): void {
    fetchConsoleMeta().then((meta) => this.set({ meta }), () => undefined);
  }

  private hear(state: ConsoleState): void {
    this.feed = { ...this.feed, state, connected: true };
    for (const { mandateId } of state.strategies) {
      if (!this.logs.has(mandateId) && !this.missed.has(mandateId)) void this.readLog(mandateId);
    }
    this.derive();
    // Balances only change with an owner or a transaction.
    const key = `${state.owner?.address} ${state.txs[0]?.hash}`;
    if (key === this.metaKey) return;
    this.metaKey = key;
    this.readMeta();
  }

  private record(decision: DecisionView): void {
    const id = decision.mandate;
    if (!id) return;
    const log = this.logs.get(id);
    if (log) this.logs.set(id, append(log, decision));
    else this.missed.get(id)?.push(decision);
    if (id === this.feed.accounts.current?.id) this.derive();
  }

  private async readLog(id: ContractId): Promise<void> {
    const missed: DecisionView[] = [];
    this.missed.set(id, missed);
    try {
      const [acted, recent] = await Promise.all([
        fetchDecisions(id, { limit: HISTORY_LIMIT, acted: true }),
        fetchDecisions(id, { limit: HISTORY_LIMIT }),
      ]);
      const seen = new Set([...acted, ...recent].map((decision) => decision.id));
      this.logs.set(id, missed.filter((decision) => !seen.has(decision.id)).reduce(append, logOf(acted, recent)));
      this.derive();
    } catch {
      // The next state asks for it again.
    } finally {
      this.missed.delete(id);
    }
  }

  private derive(): void {
    const { state } = this.feed;
    if (!state) return;
    const accounts = accountsOf(state, this.chosen, (id) => {
      const stoppedAt = state.txs.find(({ mandateId, label, status }) =>
        mandateId === id && status === "SUCCESS" && label.endsWith("owner set_mode(Stopped)"))?.at ?? 0;
      return stoppedItself(this.logs.get(id) ?? EMPTY_LOG, stoppedAt);
    });
    // Whichever agent the page shows stays the one it acts on, even when another becomes worth more.
    if (accounts.current) {
      this.chosen = accounts.current.id;
      keepAgent(this.chosen);
    }
    this.set({ accounts, log: (accounts.current && this.logs.get(accounts.current.id)) ?? EMPTY_LOG });
  }

  private set(change: Partial<Feed>): void {
    this.feed = { ...this.feed, ...change };
    this.onChange(this.feed);
  }
}
