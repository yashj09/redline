import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangleIcon,
  InfoIcon,
  KeyRoundIcon,
  RadioIcon,
  ShieldIcon,
  WalletIcon,
} from "lucide-react";
import { ActivityLogCard } from "@/components/activity-log-card";
import { AdoptLoanCard } from "@/components/adopt-loan-card";
import { IdleMarginCard } from "@/components/idle-margin-card";
import { LoanProtectionCard } from "@/components/loan-protection-card";
import { MandateSetupCard } from "@/components/mandate-setup-card";
import { PricePnlChartCard, type ChartPoint } from "@/components/price-pnl-chart-card";
import { RefinanceCard } from "@/components/refinance-card";
import { ScenarioPanelCard } from "@/components/scenario-panel-card";
import { StrategyTableCard } from "@/components/strategy-table-card";
import { UnwindPanelCard } from "@/components/unwind-panel-card";
import { Alert, AlertAction, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import {
  connectWalletOwnerApi,
  createDemoOwner,
  executeRefinanceApi,
  explainDecisionApi,
  fetchConsoleMeta,
  fetchConsoleState,
  fetchDecisions,
  fetchStrategies,
  setStrategyApi,
  forceOpenApi,
  setHeartbeatApi,
  setScenarioApi,
  startAgentApi,
  stopAgentApi,
  submitOwnerAction,
  unwindAsStrangerApi,
  type LimitsPayload,
} from "@/lib/api";
import { HOSTED, openAgentEvents } from "@/lib/transport";
import { connectStellarWallet } from "@/lib/wallet";
import {
  formatPrice18,
  formatUsdc,
  parseConsoleState,
  parseDecisionView,
  parseExplanationEvent,
  parseFeedView,
  parseTxRecord,
  price18ToNumber,
  shortAddress,
  tokenAmountToNumber,
  type ConsoleMeta,
  type ConsoleState,
  type ContractId,
  type DecisionView,
  type Mode,
  type TxRecord,
  type StrategyOption,
  type UnwindResult,
} from "@/lib/wire";

const MAX_CHART_POINTS = 120;
const REPO_URL = "https://github.com/yashj09/redline";

function connectionLabel(connected: boolean): string {
  if (HOSTED) return connected ? "Agent running" : "Agent starting";
  return connected ? "SSE live" : "SSE reconnecting";
}

export function App() {
  const [state, setState] = useState<ConsoleState | null>(null);
  const [options, setOptions] = useState<StrategyOption[]>([]);
  const [meta, setMeta] = useState<ConsoleMeta | null>(null);
  const [decisions, setDecisions] = useState<DecisionView[]>([]);
  const [chartPoints, setChartPoints] = useState<ChartPoint[]>([]);
  const [selectedMandateId, setSelectedMandateId] = useState<ContractId | null>(null);
  const [sseConnected, setSseConnected] = useState(false);

  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [lastForceOpen, setLastForceOpen] = useState<{
    tx: TxRecord;
    contractErrorCode: number | null;
  } | null>(null);
  const [lastUnwind, setLastUnwind] = useState<UnwindResult | null>(null);
  const [lastRefinanceTx, setLastRefinanceTx] = useState<TxRecord | null>(null);
  const [lastAdoptTx, setLastAdoptTx] = useState<TxRecord | null>(null);
  const [pendingRecallPool, setPendingRecallPool] = useState<ContractId | null>(null);
  const [explainingDecisionId, setExplainingDecisionId] = useState<string | null>(null);

  const selectedMandateRef = useRef<ContractId | null>(null);
  selectedMandateRef.current = selectedMandateId;
  const stateRef = useRef<ConsoleState | null>(null);
  stateRef.current = state;

  const refreshMeta = useCallback(async () => {
    try {
      const m = await fetchConsoleMeta();
      setMeta(m);
    } catch {
      // Meta refreshes on next state change.
    }
  }, []);

  const refreshDecisions = useCallback(async (mandateId?: ContractId) => {
    try {
      const rows = await fetchDecisions(mandateId, 100);
      setDecisions(rows);
    } catch {
      // Non-fatal if decisions log does not exist yet.
    }
  }, []);

  useEffect(() => {
    let active = true;

    void Promise.all([fetchConsoleState(), fetchConsoleMeta(), fetchStrategies()])
      .then(([initialState, initialMeta, strategies]) => {
        if (!active) return;
        setState(initialState);
        setMeta(initialMeta);
        setOptions(strategies);
        const firstId = initialState.strategies[0]?.mandateId ?? null;
        if (firstId) {
          setSelectedMandateId((prev) => prev ?? firstId);
        }
        void refreshDecisions(firstId ?? undefined);
      })
      .catch((err) => {
        if (!active) return;
        setErrorBanner(err instanceof Error ? err.message : String(err));
      });

    const es = openAgentEvents();
    es.onopen = () => {
      if (active) setSseConnected(true);
    };
    es.onerror = () => {
      if (active) setSseConnected(false);
    };

    es.addEventListener("state", (ev) => {
      if (!active) return;
      try {
        const next = parseConsoleState(JSON.parse((ev as MessageEvent).data));
        setState(next);
        if (!selectedMandateRef.current && next.strategies.length > 0) {
          const id = next.strategies[0]!.mandateId;
          setSelectedMandateId(id);
          void refreshDecisions(id);
        }
        void refreshMeta();
      } catch {
        // Ignore malformed SSE payload
      }
    });

    es.addEventListener("tick", (ev) => {
      if (!active) return;
      try {
        const feed = parseFeedView(JSON.parse((ev as MessageEvent).data));
        const currentSelected = selectedMandateRef.current;
        const strat = stateRef.current?.strategies.find(
          (s) => s.mandateId === currentSelected,
        );
        const timeLabel = new Date(feed.observedAt * 1000).toLocaleTimeString([], {
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
        });
        const point: ChartPoint = {
          id: `${feed.observedAt}-${Math.random().toString(36).slice(2, 6)}`,
          timeLabel,
          observedAt: feed.observedAt,
          price: price18ToNumber(feed.price),
          equity: strat ? tokenAmountToNumber(strat.equity) : null,
          pnl: strat ? tokenAmountToNumber(strat.pnl) : null,
          isScenario: feed.source === "scenario",
          scenario: feed.scenario,
        };
        setChartPoints((prev) => {
          const next = [...prev, point];
          return next.length > MAX_CHART_POINTS
            ? next.slice(next.length - MAX_CHART_POINTS)
            : next;
        });
      } catch {
        // Ignore malformed tick
      }
    });

    es.addEventListener("decision", (ev) => {
      if (!active) return;
      try {
        const decision = parseDecisionView(JSON.parse((ev as MessageEvent).data));
        setDecisions((prev) => {
          if (prev.some((d) => d.id === decision.id)) return prev;
          return [decision, ...prev].slice(0, 100);
        });
      } catch {
        // Ignore malformed decision
      }
    });

    es.addEventListener("explanation", (ev) => {
      if (!active) return;
      try {
        const update = parseExplanationEvent(JSON.parse((ev as MessageEvent).data));
        setDecisions((prev) =>
          prev.map((d) =>
            d.id === update.decisionId ? { ...d, explanation: update.explanation } : d,
          ),
        );
      } catch {
        // Ignore malformed explanation event
      }
    });

    es.addEventListener("tx", (ev) => {
      if (!active) return;
      try {
        const tx = parseTxRecord(JSON.parse((ev as MessageEvent).data));
        setState((prev) => {
          if (!prev) return prev;
          if (prev.txs.some((existing) => existing.hash === tx.hash && existing.label === tx.label)) {
            return prev;
          }
          return { ...prev, txs: [tx, ...prev.txs].slice(0, 200) };
        });
      } catch {
        // Ignore malformed tx
      }
    });

    return () => {
      active = false;
      es.close();
    };
  }, [refreshDecisions, refreshMeta]);

  const selectedStrategy = useMemo(() => {
    if (!state) return null;
    if (selectedMandateId) {
      return state.strategies.find((s) => s.mandateId === selectedMandateId) ?? state.strategies[0] ?? null;
    }
    return state.strategies[0] ?? null;
  }, [state, selectedMandateId]);

  const runAction = async (label: string, fn: () => Promise<void>) => {
    setErrorBanner(null);
    setBusyAction(label);
    try {
      await fn();
      await refreshMeta();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleUseDemoOwner = () =>
    runAction("demo-owner", async () => {
      await createDemoOwner();
      const next = await fetchConsoleState();
      setState(next);
    });

  const handleConnectWallet = () =>
    runAction("wallet-connect", async () => {
      const address = await connectStellarWallet();
      await connectWalletOwnerApi(address);
      const next = await fetchConsoleState();
      setState(next);
    });

  const handleDeploy = (limits: LimitsPayload, depositStroops: string | null, strategyKind: string) =>
    runAction("deploy", async () => {
      const ownerAddr = state?.owner?.address;
      if (!ownerAddr) throw new Error("Connect an owner or create a demo owner first.");
      const deployed = await submitOwnerAction(
        { kind: "deploy", strategyKind, limits },
        ownerAddr,
      );
      if (deployed.tx.status !== "SUCCESS" || !deployed.mandateId) {
        throw new Error(deployed.tx.error ?? "Mandate deployment failed");
      }
      setSelectedMandateId(deployed.mandateId);

      if (depositStroops) {
        const dep = await submitOwnerAction(
          { kind: "deposit", mandateId: deployed.mandateId, amount: depositStroops },
          ownerAddr,
        );
        if (dep.tx.status !== "SUCCESS") {
          throw new Error(dep.tx.error ?? "Initial deposit failed");
        }
      }

      const next = await fetchConsoleState();
      setState(next);
      await refreshDecisions(deployed.mandateId);
    });

  const handleSetMode = (mandateId: ContractId, to: Mode) =>
    runAction(`mode-${to}`, async () => {
      const ownerAddr = state?.owner?.address;
      if (!ownerAddr) throw new Error("No owner connected.");
      const res = await submitOwnerAction({ kind: "set-mode", mandateId, to }, ownerAddr);
      if (res.tx.status !== "SUCCESS") {
        throw new Error(res.tx.error ?? `set_mode(${to}) failed`);
      }
      const next = await fetchConsoleState();
      setState(next);
    });

  const handleDeposit = (mandateId: ContractId, amountStroops: string) =>
    runAction("deposit", async () => {
      const ownerAddr = state?.owner?.address;
      if (!ownerAddr) throw new Error("No owner connected.");
      const res = await submitOwnerAction(
        { kind: "deposit", mandateId, amount: amountStroops },
        ownerAddr,
      );
      if (res.tx.status !== "SUCCESS") {
        throw new Error(res.tx.error ?? "Deposit failed");
      }
      const next = await fetchConsoleState();
      setState(next);
    });

  const handleToggleAgent = (mandateId: ContractId, start: boolean) =>
    runAction(start ? "agent-start" : "agent-stop", async () => {
      if (start) {
        await startAgentApi(mandateId);
      } else {
        await stopAgentApi(mandateId);
      }
      const next = await fetchConsoleState();
      setState(next);
    });

  const handleScenario = (name: string | null) =>
    runAction("scenario", async () => {
      await setScenarioApi(name);
      const next = await fetchConsoleState();
      setState(next);
    });

  const handleForceOpen = () =>
    runAction("force-open", async () => {
      if (!selectedStrategy) throw new Error("Select a Mandate first.");
      const res = await forceOpenApi(selectedStrategy.mandateId);
      setLastForceOpen(res);
      const next = await fetchConsoleState();
      setState(next);
    });

  const handleToggleHeartbeat = (sending: boolean) =>
    runAction("heartbeat", async () => {
      if (!selectedStrategy) throw new Error("Select a Mandate first.");
      await setHeartbeatApi(sending, selectedStrategy.mandateId);
      const next = await fetchConsoleState();
      setState(next);
    });

  const handleStrangerUnwind = () =>
    runAction("unwind", async () => {
      if (!selectedStrategy) throw new Error("Select a Mandate first.");
      const res = await unwindAsStrangerApi(selectedStrategy.mandateId);
      setLastUnwind(res);
      const next = await fetchConsoleState();
      setState(next);
    });

  const handleRecallIdle = (mandateId: ContractId, pool: ContractId) =>
    runAction("recall-idle", async () => {
      const ownerAddr = state?.owner?.address;
      if (!ownerAddr) throw new Error("No owner connected.");
      setPendingRecallPool(pool);
      try {
        const res = await submitOwnerAction(
          { kind: "recall-idle", mandateId, pool, amount: "all" },
          ownerAddr,
        );
        if (res.tx.status !== "SUCCESS") {
          throw new Error(res.tx.error ?? "Recall idle failed");
        }
        const next = await fetchConsoleState();
        setState(next);
      } finally {
        setPendingRecallPool(null);
      }
    });

  const handleOpenLoan = (
    mandateId: ContractId,
    pool: ContractId,
    collateralAmount: string,
    borrowAmount: string,
  ) =>
    runAction("open-loan", async () => {
      const ownerAddr = state?.owner?.address;
      if (!ownerAddr) throw new Error("No owner connected.");
      const res = await submitOwnerAction(
        { kind: "open-loan", mandateId, pool, collateralAmount, borrowAmount },
        ownerAddr,
      );
      if (res.tx.status !== "SUCCESS") {
        throw new Error(res.tx.error ?? "Open loan failed");
      }
      const next = await fetchConsoleState();
      setState(next);
    });

  const handleCloseLoan = (mandateId: ContractId, topUp: string) =>
    runAction("close-loan", async () => {
      const ownerAddr = state?.owner?.address;
      if (!ownerAddr) throw new Error("No owner connected.");
      const res = await submitOwnerAction({ kind: "close-loan", mandateId, topUp }, ownerAddr);
      if (res.tx.status !== "SUCCESS") {
        throw new Error(res.tx.error ?? "Close loan failed");
      }
      const next = await fetchConsoleState();
      setState(next);
    });

  const handleRefinance = (mandateId: ContractId, toPool: ContractId, receiver: ContractId) =>
    runAction("refinance", async () => {
      const res = await executeRefinanceApi(mandateId, toPool, receiver);
      setLastRefinanceTx(res.tx);
      setState(res.state);
    });

  const handleAdoptLoan = (
    mandateId: ContractId,
    fromPool: ContractId,
    toPool: ContractId,
    debtLimitStroops: string,
  ) =>
    runAction("adopt-loan", async () => {
      const ownerAddr = state?.owner?.address;
      if (!ownerAddr) throw new Error("No owner connected.");
      const res = await submitOwnerAction(
        {
          kind: "adopt-loan",
          mandateId,
          fromPool,
          toPool,
          debtLimit: debtLimitStroops,
        },
        ownerAddr,
      );
      setLastAdoptTx(res.tx);
      if (res.tx.status !== "SUCCESS") {
        throw new Error(res.tx.error ?? "Adopt loan failed");
      }
      const next = await fetchConsoleState();
      setState(next);
    });

  const handleExplainDecision = async (mandateId: ContractId, decisionId: string) => {
    setErrorBanner(null);
    setExplainingDecisionId(decisionId);
    try {
      const res = await explainDecisionApi(mandateId, decisionId);
      setDecisions((prev) =>
        prev.map((d) => (d.id === res.decisionId ? { ...d, explanation: res.explanation } : d)),
      );
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : String(err));
    } finally {
      setExplainingDecisionId(null);
    }
  };

  const activeScenario =
    state?.feed?.source === "scenario" ? (state.feed.scenario ?? "scenario") : null;
  const isBusy = busyAction !== null;

  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="border-b border-border bg-card">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2">
              <ShieldIcon className="size-5 text-primary" />
              <h1 className="text-lg font-semibold tracking-tight">Redline</h1>
            </div>
            <Separator orientation="vertical" className="h-5" />
            <Badge variant={state?.runMode === "live" ? "default" : "secondary"}>
              {state ? `${state.network} · ${state.runMode}` : "connecting"}
            </Badge>
            <Badge variant={sseConnected ? "outline" : "destructive"}>
              <RadioIcon data-icon="inline-start" />
              {connectionLabel(sseConnected)}
            </Badge>
            {state?.feed && (
              <div className="flex items-center gap-1.5 font-mono text-xs text-muted-foreground">
                <span>XLM/USD {formatPrice18(state.feed.price, 4)}</span>
                {activeScenario && (
                  <Badge variant="destructive">Scenario: {activeScenario}</Badge>
                )}
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {state?.owner ? (
              <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border px-2.5 py-1 text-xs">
                <Badge variant="secondary">{state.owner.kind}</Badge>
                <span className="font-mono">{shortAddress(state.owner.address)}</span>
                {meta?.ownerUsdcBalance !== null && meta?.ownerUsdcBalance !== undefined && (
                  <span className="font-mono text-muted-foreground">
                    {formatUsdc(meta.ownerUsdcBalance, 2)}
                  </span>
                )}
              </div>
            ) : (
              <span className="text-xs text-muted-foreground">No owner connected</span>
            )}
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={isBusy}
              onClick={() => void handleConnectWallet()}
            >
              {busyAction === "wallet-connect" ? (
                <Spinner data-icon="inline-start" />
              ) : (
                <WalletIcon data-icon="inline-start" />
              )}
              Connect Wallet
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={isBusy}
              onClick={() => void handleUseDemoOwner()}
            >
              {busyAction === "demo-owner" ? (
                <Spinner data-icon="inline-start" />
              ) : (
                <KeyRoundIcon data-icon="inline-start" />
              )}
              Use demo owner
            </Button>
          </div>
        </div>
      </header>

      <main className="mx-auto flex max-w-7xl flex-col gap-6 px-4 py-6 sm:px-6">
        {state?.runMode === "paper" && (
          <Alert>
            <InfoIcon />
            <AlertTitle>Paper Trading Mode</AlertTitle>
            {HOSTED ? (
              <AlertDescription>
                The Agent runs in this browser tab with live XLM/USD prices. Mandates and fills are
                simulated, and reloading clears them. See the{" "}
                <a href={`${REPO_URL}#transactions`} target="_blank" rel="noreferrer">
                  real testnet transactions
                </a>{" "}
                or the{" "}
                <a href={REPO_URL} target="_blank" rel="noreferrer">
                  source code
                </a>
                .
              </AlertDescription>
            ) : (
              <AlertDescription>
                Using real live XLM/USD prices with simulated Mandates and fills. Run{" "}
                <code className="font-mono text-xs">pnpm demo:live</code> to trade on Stellar Testnet.
              </AlertDescription>
            )}
          </Alert>
        )}

        {activeScenario && (
          <Alert variant="destructive">
            <AlertTriangleIcon />
            <AlertTitle>Demo Scenario Override: {activeScenario}</AlertTitle>
            <AlertDescription>
              The price feed is currently running a labelled demo scenario, not the live XLM/USD market price.
            </AlertDescription>
            <AlertAction>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={isBusy}
                onClick={() => void handleScenario(null)}
              >
                Back to live price
              </Button>
            </AlertAction>
          </Alert>
        )}

        {errorBanner && (
          <Alert variant="destructive">
            <AlertTriangleIcon />
            <AlertTitle>Action Error</AlertTitle>
            <AlertDescription>{errorBanner}</AlertDescription>
            <AlertAction>
              <Button
                type="button"
                size="xs"
                variant="ghost"
                onClick={() => setErrorBanner(null)}
              >
                Dismiss
              </Button>
            </AlertAction>
          </Alert>
        )}

        {!state ? (
          <div className="flex flex-col gap-4">
            <Skeleton className="h-44 w-full rounded-xl" />
            <Skeleton className="h-64 w-full rounded-xl" />
          </div>
        ) : (
          <>
            <MandateSetupCard
              meta={meta}
              hasOwner={Boolean(state.owner)}
              busy={isBusy}
              options={options}
              onDeploy={handleDeploy}
            />

            <StrategyTableCard
              strategies={state.strategies}
              options={options}
              onStrategyChange={(id, kind) => runAction("strategy", async () => {
                setState(await setStrategyApi(id, kind));
              })}
              selectedMandateId={selectedStrategy?.mandateId ?? null}
              busy={isBusy}
              hasOwner={Boolean(state.owner)}
              onSelect={(id) => {
                setSelectedMandateId(id);
                void refreshDecisions(id);
              }}
              onSetMode={handleSetMode}
              onDeposit={handleDeposit}
              onToggleAgent={handleToggleAgent}
            />

            <PricePnlChartCard
              points={chartPoints}
              activeScenario={activeScenario}
              hasSelectedMandate={Boolean(selectedStrategy)}
            />

            <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
              <IdleMarginCard
                runMode={state.runMode}
                selectedStrategy={selectedStrategy}
                hasOwner={Boolean(state.owner)}
                busy={isBusy}
                pendingPool={pendingRecallPool}
                onRecallIdle={handleRecallIdle}
              />
              <LoanProtectionCard
                runMode={state.runMode}
                selectedStrategy={selectedStrategy}
                hasOwner={Boolean(state.owner)}
                busy={isBusy}
                pendingAction={
                  busyAction === "open-loan" || busyAction === "close-loan" ? busyAction : null
                }
                onOpenLoan={handleOpenLoan}
                onCloseLoan={handleCloseLoan}
              />
              <AdoptLoanCard
                runMode={state.runMode}
                hasOwner={Boolean(state.owner)}
                ownerAddress={state.owner?.address ?? null}
                selectedStrategy={selectedStrategy}
                busy={isBusy}
                adopting={busyAction === "adopt-loan"}
                lastAdoptTx={lastAdoptTx}
                onAdoptLoan={handleAdoptLoan}
              />
              <RefinanceCard
                runMode={state.runMode}
                selectedStrategy={selectedStrategy}
                busy={isBusy}
                refinancing={busyAction === "refinance"}
                lastRefinanceTx={lastRefinanceTx}
                onRefinance={handleRefinance}
              />
            </div>

            <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
              <ScenarioPanelCard
                activeScenario={activeScenario}
                selectedStrategy={selectedStrategy}
                busy={isBusy}
                forceOpenPending={busyAction === "force-open"}
                lastForceOpen={lastForceOpen}
                onScenario={handleScenario}
                onForceOpen={handleForceOpen}
              />
              <UnwindPanelCard
                selectedStrategy={selectedStrategy}
                busy={isBusy}
                lastUnwind={lastUnwind}
                onToggleHeartbeat={handleToggleHeartbeat}
                onStrangerUnwind={handleStrangerUnwind}
              />
            </div>

            <ActivityLogCard
              decisions={decisions}
              txs={state.txs}
              aiEnabled={Boolean(meta?.ai.enabled)}
              explainingDecisionId={explainingDecisionId}
              onExplainDecision={handleExplainDecision}
            />
          </>
        )}
      </main>
    </div>
  );
}
