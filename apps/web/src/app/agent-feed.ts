import { fetchConsoleMeta, fetchConsoleState, fetchDecisions, fetchStrategies } from "@/lib/api";
import { openAgentEvents } from "@/lib/transport";
import {
  parseConsoleState,
  parseDecisionView,
  parseExplanationEvent,
  price18ToNumber,
  tokenAmountToNumber,
  type ConsoleMeta,
  type ConsoleState,
  type ContractId,
  type DecisionView,
  type ExplanationEventView,
  type StrategyOption,
  type StrategyRow,
} from "@/lib/wire";
import { accountsOf } from "./account";
import { keepAgent, lastAgent } from "./kept";
import { append, explained, logOf, stoppedItself } from "./agent-log";
import { EMPTY_LOG, type AgentLog } from "./log";
import { thoughtOf } from "./agent-numbers";
import { backlog, decisionLines, ownerLine, priceLine, write, type LogLine } from "./log-lines";
import { addEarlier, addTick, type Candle } from "../market/candles";
import { EMPTY_FEED, type Feed, type Sample } from "./owner-view";

const HISTORY_LIMIT = 500;
/** Every trade and refusal, for the totals. Weeks of them. */
const ACTED_LIMIT = 5_000;
const MOST_SAMPLES = 1_200;
/** Agent seconds between two lines about what it is thinking, at each clock speed. */
const THOUGHT_EVERY = { practice: 120, live: 60 };

/** What the page has seen one agent do since it opened. */
interface Watched {
  readonly latest: DecisionView | null;
  readonly lines: readonly LogLine[];
  readonly samples: readonly Sample[];
  readonly checkIn: number;
  readonly thoughtAt: number;
  readonly running: boolean;
}

const UNWATCHED: Watched = { latest: null, lines: [], samples: [], checkIn: 0, thoughtAt: 0, running: false };

/** Keeps the Agent's state and decisions current from its event stream. */
export class AgentFeed {
  private feed = EMPTY_FEED;
  private chosen = lastAgent();
  private metaKey = "";
  private readonly logs = new Map<ContractId, AgentLog>();
  /** Decisions that arrive while an agent's older ones are still loading. */
  private readonly missed = new Map<ContractId, DecisionView[]>();
  private readonly watched = new Map<ContractId, Watched>();
  private scenario: string | null | undefined;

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
    this.feed = { ...this.feed, state, connected: true, prices: this.priced(state) };
    for (const row of state.strategies) this.watch(row, state);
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
    this.note(id, decision);
    if (id === this.feed.accounts.current?.id) this.derive();
  }

  private async readLog(id: ContractId): Promise<void> {
    const missed: DecisionView[] = [];
    this.missed.set(id, missed);
    try {
      const [acted, recent] = await Promise.all([
        fetchDecisions(id, { limit: ACTED_LIMIT, acted: true }),
        fetchDecisions(id, { limit: HISTORY_LIMIT }),
      ]);
      const seen = new Set([...acted, ...recent].map((decision) => decision.id));
      this.logs.set(id, missed.filter((decision) => !seen.has(decision.id)).reduce(append, logOf(acted, recent)));
      this.recall(id, acted, recent);
      this.derive();
    } catch {
      // The next state asks for it again.
    } finally {
      this.missed.delete(id);
    }
  }

  private get live(): boolean {
    return this.feed.state?.runMode === "live";
  }

  private priced({ feed, now }: ConsoleState): readonly Candle[] {
    if (!feed) return this.feed.prices;
    const scenario = feed.source === "scenario" ? (feed.scenario ?? "script") : null;
    if (scenario !== (this.scenario ?? null)) {
      const line = priceLine(now, scenario);
      for (const [id, watched] of this.watched) this.watched.set(id, { ...watched, lines: write(watched.lines, [line]) });
    }
    this.scenario = scenario;
    return addTick(this.feed.prices, { at: feed.observedAt, price: price18ToNumber(feed.price), scripted: scenario !== null, session: true });
  }

  /** Reads what changed in one agent's row: a check-in, its result, or a transaction of the owner's. */
  private watch(row: StrategyRow, { now, txs }: ConsoleState): void {
    const { mandateId: id, heartbeat, agentRunning, totalPnl, lifecycle } = row;
    const known = this.watched.get(id);
    const before = known ?? UNWATCHED;
    const own = txs.filter(({ mandateId }) => mandateId === id).flatMap((tx) => ownerLine(tx) ?? []).reverse();
    const started: LogLine[] = known && agentRunning && !before.running
      ? [{ id: `start-${now}`, at: now, tag: "AGENT", text: "reading the XLM price every 5 s" }]
      : [];
    const checkedIn: LogLine[] = heartbeat.lastLedger > before.checkIn && before.checkIn > 0 && agentRunning
      ? [{ id: `beat-${heartbeat.lastLedger}`, at: now, tag: "BEAT", text: this.live ? "check-in accepted" : "practice check-in accepted" }]
      : [];
    const result = tokenAmountToNumber(totalPnl);
    const last = before.samples.at(-1);
    const samples = lifecycle === "Unwound" || last?.at === now ? before.samples : thinned([...before.samples, { at: now, result }]);
    this.watched.set(id, {
      ...before,
      checkIn: heartbeat.lastLedger,
      running: agentRunning,
      samples,
      lines: write(before.lines, [...own, ...started, ...checkedIn]),
    });
  }

  /** Puts a decision in the log, and now and then what the agent thinks while it does nothing. */
  private note(id: ContractId, decision: DecisionView): void {
    const before = this.watched.get(id) ?? UNWATCHED;
    const row = this.feed.state?.strategies.find(({ mandateId }) => mandateId === id);
    const limit = row ? tokenAmountToNumber(row.limits.maxPositionNotional) : null;
    const lines = [...decisionLines(decision, { live: this.live, limit })];
    const every = this.live ? THOUGHT_EVERY.live : THOUGHT_EVERY.practice;
    const quiet = decision.intentKind === "hold" && row?.mode === "Normal" && decision.at - before.thoughtAt >= every;
    if (quiet) {
      const { word, headline } = thoughtOf(decision, row.strategyKind, row.position?.side ?? null);
      lines.push({ id: decision.id, at: decision.at, tag: "AGENT", thought: true, text: headline ? `${word.toLowerCase()}, ${headline}` : word.toLowerCase() });
    }
    this.watched.set(id, {
      ...before,
      latest: decision,
      lines: write(before.lines, lines),
      thoughtAt: lines.length > 0 ? decision.at : before.thoughtAt,
    });
  }

  /** What an agent did before this page was open. */
  private recall(id: ContractId, acted: readonly DecisionView[], recent: readonly DecisionView[]): void {
    const before = this.watched.get(id) ?? UNWATCHED;
    const old = backlog(acted.slice(0, HISTORY_LIMIT).reverse(), this.feed.state?.txs ?? [], id, this.live);
    this.watched.set(id, { ...before, latest: before.latest ?? recent[0] ?? null, lines: write(old, before.lines) });
    const ticks = [...recent].reverse().map(({ at, price, source }) => ({ at, price: price18ToNumber(price), scripted: source === "scenario" }));
    this.feed = { ...this.feed, prices: addEarlier(this.feed.prices, ticks) };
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
    const { latest, lines, samples } = (accounts.current && this.watched.get(accounts.current.id)) ?? UNWATCHED;
    this.set({ accounts, latest, lines, samples, log: (accounts.current && this.logs.get(accounts.current.id)) ?? EMPTY_LOG });
  }

  private set(change: Partial<Feed>): void {
    this.feed = { ...this.feed, ...change };
    this.onChange(this.feed);
  }
}

/** Keeps a long run drawable: once there are too many, the older half keeps every second one. */
function thinned(samples: readonly Sample[]): readonly Sample[] {
  if (samples.length <= MOST_SAMPLES) return samples;
  const half = samples.length >> 1;
  return samples.filter((_, i) => i >= half || i % 2 === 0);
}
