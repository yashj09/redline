import {
  connectWalletOwnerApi,
  createDemoOwner,
  executeRefinanceApi,
  explainDecisionApi,
  fetchConsoleMeta,
  forceOpenApi,
  returnEverything,
  setHeartbeatApi,
  setScenarioApi,
  setStrategyApi,
  startAgentApi,
  startDemoApi,
  stopAgentApi,
  submitOwnerAction,
  unwindAsStrangerApi,
  type OwnerActionPayload,
} from "@/lib/api";
import { tokenAmountToNumber } from "@/lib/units";
import type { ContractId, StrategyRow, TxRecord } from "@/lib/wire";
import type { ContractAnswer } from "@/lib/contract-check";
import type { Account } from "./account";
import { ASKED_LIMIT, NO_ASK } from "./ask";
import { AgentFeed } from "./agent-feed";
import { mayHaveLanded, MoneyStillInside, NoLongerAgreed, plainError } from "./errors";
import { cents, changesBetween, ledgersIn, limitsOf, NEW_DRAFT, rulesOf, toTokens, type Draft, type Rules } from "./rules";
import { keepDraft } from "./kept";
import { isCalm, phaseOf, type Passed } from "./drills";
import { newView, type Edit, type Feed, type OwnerView, type Payout, type Task } from "./owner-view";
import { newRun, nextStep, type SetupStep } from "./setup-run";
import { cashIn, offer, whyOff, type Deal } from "./taking";

const LOCK_POLL_MS = 1_000;
/** Doing one of these twice costs money. Setting up looks at what has landed before each step, so it is not one of them. */
const MOVES_MONEY: ReadonlySet<Task> = new Set<Task>([
  "add", "take", "passer-by", "too-much", "recall", "open-loan", "close-loan", "adopt-loan", "refinance",
]);

type AskContract = (notional: bigint) => Promise<ContractAnswer>;

/** Loaded on the first question, because the Stellar SDK is large. */
const askTestnet: AskContract = async (notional) => {
  try {
    const { askContract } = await import("@/lib/contract-check");
    return await askContract(notional);
  } catch {
    return { kind: "unavailable", reason: "This page could not load the contract check" };
  }
};

/** Everything the owner can do, one thing at a time. */
export class OwnerStore {
  private view: OwnerView = newView();
  private readonly listeners = new Set<() => void>();
  private loading: Promise<void>;
  private questions = 0;
  private readonly feed = new AgentFeed((feed) => this.hear(feed));

  constructor(private readonly askContract: AskContract = askTestnet) {
    this.loading = this.load();
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getView = (): OwnerView => this.view;

  load = async (): Promise<void> => {
    this.set({ offline: null });
    await this.feed.load().catch((error: unknown) => this.set({ offline: this.explain(error) }));
  };

  /** Practice has an agent at work from the first second. One that is already there is left alone. */
  begin = async (): Promise<void> => {
    if (this.view.offline) this.loading = this.load();
    await this.loading;
    const { state } = this.view;
    if (state?.runMode === "paper" && state.strategies.length === 0) await this.startDemo();
  };

  /** Replaces the last practice agent with a new one, unless the owner has made it their own. */
  startDemo = () =>
    this.run("demo", async () => {
      const { mandate } = await startDemoApi();
      this.set({ demo: mandate, payout: null });
      await this.feed.refresh();
      this.choose(mandate);
    });

  /** Asks the deployed contract on testnet whether one trade of this size is inside its limit. */
  ask = async (amount: number): Promise<void> => {
    if (this.view.ask.kind === "asking") return;
    this.questions += 1;
    const id = this.questions;
    this.set({ ask: { kind: "asking", id, amount, since: Date.now() } });
    const answer = await this.askContract(toTokens(amount));
    const at = this.view.state?.now ?? Math.floor(Date.now() / 1_000);
    this.set({ asked: [...this.view.asked, { id, at, amount, limit: ASKED_LIMIT, answer }] });
    if (answer.kind === "refused") this.pass("limit");
    // A drill that started meanwhile has the page now. The answer is still in the log.
    if (this.isAsking(id)) this.set({ ask: { kind: "answered", id, amount, answer } });
  };

  dropAsk = (): void => {
    if (this.view.ask.kind !== "none") this.set({ ask: NO_ASK });
  };

  choose = (id: ContractId | null): void => {
    this.set({ edit: null, failure: null, loanTx: null });
    this.feed.choose(id);
  };

  /** Once the owner has read how much came back. */
  dropPayout = (): void => this.set({ payout: null });

  /** Once the owner has put away the window that said it. */
  dropFailure = (): void => this.set({ failure: null });

  /** Home is for agents that still hold money. A closed one gives way to one that does. */
  showOpen = (): void => {
    const { current, open } = this.view.accounts;
    if (current?.status === "closed" && open.length > 0) this.choose(null);
  };

  setDraft = (change: Partial<Draft>): void => {
    const draft = { ...this.view.draft, ...change };
    keepDraft(draft);
    this.set({ draft, failure: null });
  };
  setEdit = (edit: Edit | null): void => this.set({ edit, failure: null });

  connectDemo = () => this.run("connect-demo", createDemoOwner);

  connectWallet = () =>
    this.run("connect-wallet", async () => {
      const { connectStellarWallet } = await import("@/lib/wallet");
      await connectWalletOwnerApi(await connectStellarWallet());
    });

  startSetup = (): Promise<boolean> => {
    this.set({ setup: newRun(this.view.draft, this.rows) });
    return this.continueSetup();
  };

  /** Goes on from the first step that has not happened yet. */
  continueSetup = (): Promise<boolean> =>
    this.run("setup", async () => {
      await this.feed.refresh();
      for (;;) {
        const run = this.view.setup;
        if (!run) return;
        const next = nextStep(run, this.rows);
        this.set({ setup: { ...run, ...next, failure: null } });
        if (!next.step) break;
        await this.takeStep(next.step);
        const { setup } = this.view;
        this.set({ setup: setup && { ...setup, done: [...setup.done, next.step] } });
        await this.feed.refresh();
      }
      await this.runMarket();
      this.choose(this.view.setup?.mandateId ?? null);
      this.set({ setup: null });
      this.setDraft(NEW_DRAFT);
    });

  /** The deposit is the one thing the owner may still change halfway. */
  setSetupDeposit = (deposit: number): void => {
    const { setup } = this.view;
    if (setup) this.set({ setup: { ...setup, draft: { ...setup.draft, deposit } } });
  };

  forgetSetup = (): void => this.set({ setup: null, failure: null });

  stop = () => this.run("stop", () => this.asOwner({ kind: "set-mode", mandateId: this.current.id, to: "Stopped" }));

  /** Whatever stopped it, puts it back to work under the same rules. */
  again = () => this.run("again", () => this.backToWork(this.current.id));

  save = (mandateId: ContractId, rules: Rules) =>
    this.run("save", async () => {
      this.dropAsk();
      await this.feed.refresh();
      const account = this.accountOf(mandateId);
      const { row, status, needsYou, worth } = account;
      const newStrategy = rules.strategy !== row.strategyKind;
      if (newStrategy && row.usage.inMarket > 0n) throw new Error("Changing strategy requires no open positions");
      const changes = {
        ...changesBetween(rulesOf(account), rules, worth),
        // The contract takes no change to rules that have ended, unless it also says when the new ones end.
        ...(status === "expired" ? { expiresInLedgers: ledgersIn(rules.days) } : {}),
      };
      if (Object.keys(changes).length > 0) await this.asOwner({ kind: "set-limits", mandateId, changes });
      if (newStrategy) await this.changeStrategy(row, rules.strategy);
      await this.feed.refresh();
      if (needsYou || status === "stopped") await this.backToWork(mandateId);
      this.set({ edit: null });
    });

  add = (amount: number) =>
    this.run("add", () =>
      this.asOwner({ kind: "deposit", mandateId: this.current.id, amount: toTokens(amount).toString() }));

  /** Does what the owner agreed to, or nothing at all when the agent has changed too much for that. */
  take = (deal: Deal) =>
    this.run("take", async () => {
      await this.feed.refresh();
      const account = this.accountOf(deal.id);
      const why = whyOff(deal, account);
      if (why) throw new NoLongerAgreed(why);
      await (deal.choice === "all" ? this.takeAll(account) : this.takePart(account, deal.choice));
    });

  crash = () => {
    this.dropAsk();
    return this.run("crash", () => setScenarioApi("crash"));
  };
  rally = () => this.run("rally", () => setScenarioApi("rally"));
  livePrice = () => this.run("live-price", () => setScenarioApi(null));

  /** Sends a trade the Agent's own checks would never let out, so only the contract is left to say no. */
  askForTooMuch = (amount: number) =>
    this.run("too-much", () => forceOpenApi(this.current.id, toTokens(amount)));

  silence = () => {
    this.dropAsk();
    return this.run("silence", async () => {
      const { id } = this.current;
      await setHeartbeatApi(false, id);
      await stopAgentApi(id);
    });
  };

  closeAsPasserBy = () =>
    this.run("passer-by", async () => {
      const { current } = this;
      const { id, inMarket } = current;
      const { returnedToOwner, bountyPaid, tx } = await unwindAsStrangerApi(id);
      const amount = cents(tokenAmountToNumber(returnedToOwner));
      const fee = cents(tokenAmountToNumber(bountyPaid));
      this.set({ payout: { id, amount, by: "passer-by", fee, sold: inMarket > 0, ...(await this.closed(current)), tx } });
      this.pass("silence");
    });

  explainDecision = (decisionId: string) =>
    this.run("explain", async () => this.feed.explain(await explainDecisionApi(this.current.id, decisionId)));

  recall = (pool: ContractId) =>
    this.loan("recall", { kind: "recall-idle", mandateId: this.current.id, pool, amount: "all" });
  openLoan = (pool: ContractId, collateralAmount: string, borrowAmount: string) =>
    this.loan("open-loan", { kind: "open-loan", mandateId: this.current.id, pool, collateralAmount, borrowAmount });
  closeLoan = (topUp: string) =>
    this.loan("close-loan", { kind: "close-loan", mandateId: this.current.id, topUp });
  adoptLoan = (fromPool: ContractId, toPool: ContractId, debtLimit: string) =>
    this.loan("adopt-loan", { kind: "adopt-loan", mandateId: this.current.id, fromPool, toPool, debtLimit });
  refinance = (toPool: ContractId, receiver: ContractId) =>
    this.run("refinance", async () =>
      this.set({ loanTx: (await executeRefinanceApi(this.current.id, toPool, receiver)).tx }));

  private loan(task: Task, action: OwnerActionPayload): Promise<boolean> {
    return this.run(task, async () => this.set({ loanTx: await this.asOwner(action) }));
  }

  private async takePart(account: Account, amount: number): Promise<void> {
    const { id } = account;
    const tx = await this.asOwner({ kind: "withdraw", mandateId: id, amount: toTokens(amount).toString() });
    const left = cents(cashIn(account) - amount);
    this.set({ payout: { id, amount, by: "owner", fee: 0, sold: false, left, closed: false, loan: null, tx } });
  }

  /** Closes the account. A fresh trade cannot be sold for 30 seconds, so this waits for it and then finishes. */
  private async takeAll(account: Account): Promise<void> {
    const { id, inMarket } = account;
    const before = await this.walletBalance();
    this.set({ waiting: inMarket > 0 ? "Selling the trade" : "Closing the account" });
    const tx = await this.closeAccount(id);
    // The money has left by now, so a page that cannot read the wallet still says so.
    const after = await this.walletBalance().catch(() => null);
    const amount = before !== null && after !== null ? cents(after - before) : offer(account, "all").amount;
    this.set({ payout: { id, amount, by: "owner", fee: 0, sold: inMarket > 0, ...(await this.closed(account)), tx } });
  }

  /** What happens to the agent takes the place of an answer that was only about a question. */
  private hear(feed: Feed): void {
    const place = ({ state, accounts: { current } }: Feed) => {
      const phase = phaseOf(current, state);
      return current && `${current.id} ${current.status} ${isCalm(phase) ? "calm" : phase}`;
    };
    const [before, now] = [place(this.view), place(feed)];
    this.set({ ...feed, ...(before !== null && before !== now ? { ask: NO_ASK } : {}) });
    if (feed.accounts.current?.status === "locked") this.pass("brake");
  }

  private pass(test: keyof Passed): void {
    if (!this.view.passed[test]) this.set({ passed: { ...this.view.passed, [test]: true } });
  }

  private isAsking(id: number): boolean {
    const { ask } = this.view;
    return ask.kind === "asking" && ask.id === id;
  }

  private get live(): boolean {
    return this.view.state?.runMode === "live";
  }

  private get rows(): readonly StrategyRow[] {
    return this.view.state?.strategies ?? [];
  }

  private get current(): Account {
    const { current } = this.view.accounts;
    if (!current) throw new Error("There is no agent yet");
    return current;
  }

  private accountOf(id: ContractId): Account {
    const { current, open } = this.view.accounts;
    const account = current?.id === id ? current : open.find((candidate) => candidate.id === id);
    if (!account) throw new Error("This agent is gone");
    return account;
  }

  private ownerAddress(): string {
    const address = this.view.state?.owner?.address;
    if (!address) throw new Error("No owner connected");
    return address;
  }

  private async asOwner(action: OwnerActionPayload): Promise<TxRecord> {
    const { tx, mandateId } = await submitOwnerAction(action, this.ownerAddress());
    if (tx.status !== "SUCCESS") throw new Error(tx.error ?? "The transaction failed");
    const { setup } = this.view;
    if (action.kind === "deploy" && mandateId && setup) this.set({ setup: { ...setup, mandateId } });
    return tx;
  }

  private async takeStep(step: SetupStep): Promise<unknown> {
    const { draft, mandateId } = this.view.setup!;
    switch (step) {
      case "deploy":
        return this.asOwner({ kind: "deploy", strategyKind: draft.strategy, limits: limitsOf(draft, this.live) });
      case "deposit":
        return this.asOwner({ kind: "deposit", mandateId: mandateId!, amount: toTokens(draft.deposit).toString() });
      case "allow":
        return this.asOwner({ kind: "set-mode", mandateId: mandateId!, to: "Normal" });
      case "start":
        return startAgentApi(mandateId!);
    }
  }

  /** The Agent only takes a new strategy while it is stopped. It goes on after that, whichever one it ended up with. */
  private async changeStrategy({ mandateId, agentRunning }: StrategyRow, strategy: string): Promise<void> {
    await stopAgentApi(mandateId);
    try {
      await setStrategyApi(mandateId, strategy);
    } finally {
      if (agentRunning) await startAgentApi(mandateId);
    }
  }

  private async backToWork(mandateId: ContractId): Promise<void> {
    const { status, row } = this.accountOf(mandateId);
    if (status === "expired") {
      await this.asOwner({ kind: "set-limits", mandateId, changes: { expiresInLedgers: ledgersIn(NEW_DRAFT.days) } });
    }
    if (row.mode !== "Normal") await this.asOwner({ kind: "set-mode", mandateId, to: "Normal" });
    if (!row.heartbeat.sending) await setHeartbeatApi(true, mandateId);
    if (!row.agentRunning) await startAgentApi(mandateId);
    await this.runMarket();
  }

  /** Nothing trades on a price that a crash left flat. */
  private async runMarket(): Promise<void> {
    if (!this.live) await setScenarioApi("practice");
  }

  private async closeAccount(id: ContractId): Promise<TxRecord> {
    for (;;) {
      try {
        const tx = await returnEverything(this.rowOf(id), this.ownerAddress());
        if (tx.status !== "SUCCESS") throw new Error(tx.error ?? "The account was not closed");
        return tx;
      } catch (error) {
        if (!/#721\b/.test(String(error))) {
          await this.feed.refresh().catch(() => undefined);
          throw this.rowOf(id).lifecycle === "Killed" ? new MoneyStillInside(error) : error;
        }
        await this.untilUnlocked(id);
      }
    }
  }

  /** The contract closes an account even when its cash could not repay the loan. */
  private async closed({ id, row }: Account): Promise<Pick<Payout, "left" | "closed" | "loan">> {
    await this.feed.refresh().catch(() => undefined);
    const stillOwes = this.rowOf(id).lending.loan !== null;
    return { left: 0, closed: true, loan: row.lending.loan === null ? null : stillOwes ? "open" : "repaid" };
  }

  private async untilUnlocked(id: ContractId): Promise<void> {
    for (;;) {
      await pause(LOCK_POLL_MS);
      await this.feed.refresh();
      const { state } = this.view;
      const unlocksAt = this.rowOf(id).position?.unlocksAt ?? 0;
      const seconds = Math.ceil((unlocksAt - (state?.now ?? 0)) / (state?.clockSpeed ?? 1));
      if (seconds < 0) return;
      this.set({ waiting: `It can be sold in ${seconds + 1} s` });
    }
  }

  private rowOf(id: ContractId): StrategyRow {
    const row = this.rows.find(({ mandateId }) => mandateId === id);
    if (!row) throw new Error("This agent is gone");
    return row;
  }

  private async walletBalance(): Promise<number | null> {
    const { ownerUsdcBalance } = await fetchConsoleMeta();
    return ownerUsdcBalance === null ? null : tokenAmountToNumber(ownerUsdcBalance);
  }

  private async run(task: Task, work: () => Promise<unknown>): Promise<boolean> {
    if (this.view.busy) return false;
    this.set({ busy: task, failure: null, waiting: null });
    try {
      await work();
      await this.feed.refresh();
      return true;
    } catch (error) {
      const sent = MOVES_MONEY.has(task);
      const text = this.explain(error, sent);
      const { setup } = this.view;
      this.set({ failure: { task, text, unknown: mayHaveLanded(error, sent) }, setup: task === "setup" && setup ? { ...setup, failure: text } : setup });
      await this.feed.refresh().catch(() => undefined);
      return false;
    } finally {
      this.set({ busy: null, waiting: null });
      this.feed.readMeta();
    }
  }

  private explain(error: unknown, sent = false): string {
    const wallet = this.view.meta?.ownerUsdcBalance ?? null;
    return plainError(error, { live: this.live, sent, wallet: wallet === null ? null : tokenAmountToNumber(wallet) });
  }

  private set(change: Partial<OwnerView>): void {
    this.view = { ...this.view, ...change };
    for (const listener of this.listeners) listener();
  }
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
