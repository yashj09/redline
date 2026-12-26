import type { ContractAnswer } from "../lib/contract-check";
import { tokenAmountToNumber, type ConsoleState } from "../lib/wire";
import { LIMIT, newRun, reduce, type Command, type StageEvent, type StageState } from "../stage/machine";
import type { MoveAction } from "../stage/move-rules";
import { sceneOf, type Scene } from "../stage/scene";
import { EMPTY_HISTORY, recordDecision, recordState, type History } from "./history";
import type { AgentLink, EngineNews } from "./agent-link";

const STROOPS_PER_CENT = 100_000n;
/** Shown until the engine reports its own speed. */
const PRACTICE_SPEED = 10;

export interface PracticeDeps {
  readonly openLink: () => Promise<AgentLink>;
  readonly askContract: (notional: bigint) => Promise<ContractAnswer>;
  readonly now: () => number;
}

export interface PracticeView {
  readonly scene: Scene;
  readonly history: History;
  readonly feed: ConsoleState["feed"];
  readonly clockSpeed: number;
}

/** Runs the practice Agent for the stage: sends the visitor's moves out and brings the engine's news in. */
export class PracticeStore {
  private stage: StageState;
  private history = EMPTY_HISTORY;
  private engine: ConsoleState | null = null;
  private link: Promise<AgentLink> | null = null;
  private unfollow: (() => void) | null = null;
  private view: PracticeView;
  private readonly listeners = new Set<() => void>();

  constructor(private readonly deps: PracticeDeps) {
    this.stage = newRun(0, deps.now());
    this.view = this.nextView();
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getView = (): PracticeView => this.view;
  getStage = (): StageState => this.stage;

  /** Moves the story on. The stage calls this every frame. */
  tick = (): void => {
    this.dispatch({ type: "tick" });
  };

  act = (action: MoveAction): void => {
    if (action === "start") void this.start();
    else if (action === "break") this.dispatch({ type: "break" });
    else void this.command(action);
  };

  grab = (): void => void this.dispatch({ type: "grab" });
  drag = (amount: number): void => void this.dispatch({ type: "drag", amount });
  release = (): void => void this.dispatch({ type: "release" });
  cancel = (): void => void this.dispatch({ type: "cancel" });
  try = (amount: number): void => void this.dispatch({ type: "try", amount });

  /** The visitor is back on the page. Their agent carries on, unless they closed it or moved its line meanwhile. */
  resume = (): void => {
    const { mandate, trouble } = this.stage;
    const row = this.engine?.strategies.find(({ mandateId }) => mandateId === mandate);
    if (!mandate) {
      if (trouble) void this.start();
    } else if (!row || row.lifecycle !== "Active" || tokenAmountToNumber(row.limits.maxPositionNotional) !== LIMIT) {
      void this.start();
    }
  };

  start = async (): Promise<void> => {
    this.dispatch({ type: "start" });
    const { run } = this.stage;
    try {
      const link = await this.connect();
      const { mandate, state } = await link.start();
      if (this.dispatch({ type: "started", run, mandate })) this.hear({ state });
    } catch {
      this.dispatch({ type: "start-failed", run });
    }
  };

  private async command(command: Command): Promise<void> {
    const { mandate, run } = this.stage;
    if (!mandate || !this.dispatch({ type: "command", command })) return;
    try {
      const link = await this.connect();
      const payout = await link[command](mandate);
      this.dispatch({ type: "command-done", run, ...(payout ? { payout } : {}) });
    } catch {
      this.dispatch({ type: "command-done", run });
    }
    if (this.engine) this.dispatch({ type: "engine", state: this.engine });
  }

  private connect(): Promise<AgentLink> {
    this.link ??= this.deps.openLink().then(
      (link) => {
        this.unfollow = link.follow((news) => this.hear(news));
        return link;
      },
      (error: unknown) => {
        this.link = null;
        throw error;
      },
    );
    return this.link;
  }

  private hear({ state, decision }: EngineNews): void {
    if (state) {
      this.engine = state;
      // The engine may have replaced the account under us, so the stage picks which one to follow.
      this.dispatch({ type: "engine", state });
      const { mandate } = this.stage;
      if (mandate) this.history = recordState(this.history, state, mandate);
    }
    if (decision) this.history = recordDecision(this.history, decision);
    this.refresh();
  }

  private dispatch(event: StageEvent): boolean {
    const before = this.stage;
    this.stage = reduce(before, event, this.deps.now());
    const { ask } = this.stage;
    if (ask.kind === "asking" && ask.id !== before.asks) void this.askContract(ask.id, ask.amount);
    this.refresh();
    return this.stage !== before;
  }

  private async askContract(id: number, amount: number): Promise<void> {
    const answer = await this.deps.askContract(BigInt(Math.round(amount * 100)) * STROOPS_PER_CENT);
    this.dispatch({ type: "answer", id, answer });
  }

  private nextView(): PracticeView {
    return {
      scene: sceneOf(this.stage, this.history.acts, this.deps.now()),
      history: this.history,
      feed: this.engine?.feed ?? null,
      clockSpeed: this.engine?.clockSpeed ?? PRACTICE_SPEED,
    };
  }

  /** Tells React only when the words or numbers on the page change, not on every frame. */
  private refresh(): void {
    const next = this.nextView();
    const same = sameScene(next.scene, this.view.scene);
    if (same && next.history === this.view.history && next.feed === this.view.feed) return;
    this.view = same ? { ...next, scene: this.view.scene } : next;
    for (const listener of this.listeners) listener();
  }

  dispose(): void {
    this.unfollow?.();
    this.listeners.clear();
  }
}

const sameScene = (a: Scene, b: Scene): boolean => JSON.stringify(a) === JSON.stringify(b);
