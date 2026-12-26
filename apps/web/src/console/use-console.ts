import { useCallback, useEffect, useRef, useState } from "react";
import { fetchConsoleMeta, fetchConsoleState, fetchDecisions, fetchStrategies } from "@/lib/api";
import { openAgentEvents } from "@/lib/transport";
import {
  parseConsoleState,
  parseDecisionView,
  parseExplanationEvent,
  parseFeedView,
  parseTxRecord,
  price18ToNumber,
  tokenAmountToNumber,
  type ConsoleMeta,
  type ConsoleState,
  type ContractId,
  type DecisionView,
  type ExplanationEventView,
  type StrategyOption,
  type TxRecord,
} from "@/lib/wire";

const MAX_DECISIONS = 100;
const MAX_TXS = 200;
const MAX_POINTS = 120;

export interface PricePoint {
  readonly at: number;
  readonly price: number;
  readonly worth: number | null;
  readonly scenario: string | null;
}

export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function addTx(state: ConsoleState, tx: TxRecord): ConsoleState {
  if (state.txs.some(({ hash, label }) => hash === tx.hash && label === tx.label)) return state;
  return { ...state, txs: [tx, ...state.txs].slice(0, MAX_TXS) };
}

const explain = ({ decisionId, explanation }: ExplanationEventView) => (decisions: readonly DecisionView[]) =>
  decisions.map((decision) => (decision.id === decisionId ? { ...decision, explanation } : decision));

/** The Agent's state, kept current by its event stream. */
export function useConsole() {
  const [state, setState] = useState<ConsoleState | null>(null);
  const [meta, setMeta] = useState<ConsoleMeta | null>(null);
  const [options, setOptions] = useState<readonly StrategyOption[]>([]);
  const [decisions, setDecisions] = useState<readonly DecisionView[]>([]);
  const [points, setPoints] = useState<readonly PricePoint[]>([]);
  const [chosen, setChosen] = useState<ContractId | null>(null);
  const [connected, setConnected] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const selected = state?.strategies.find(({ mandateId }) => mandateId === chosen) ?? state?.strategies[0] ?? null;
  const selectedId = selected?.mandateId ?? null;
  const latest = useRef({ selected });
  latest.current = { selected };

  useEffect(() => {
    let active = true;
    Promise.all([fetchConsoleState(), fetchStrategies()]).then(
      ([firstState, strategies]) => {
        if (!active) return;
        setState((current) => current ?? firstState);
        setOptions(strategies);
      },
      (error: unknown) => active && setLoadError(errorText(error)),
    );

    const events = openAgentEvents();
    const on = <T,>(name: string, parse: (raw: unknown) => T, use: (value: T) => void) =>
      events.addEventListener(name, (event) => use(parse(JSON.parse((event as MessageEvent<string>).data))));
    events.onopen = () => setConnected(true);
    events.onerror = () => setConnected(false);
    on("state", parseConsoleState, setState);
    on("tx", parseTxRecord, (tx) => setState((current) => current && addTx(current, tx)));
    on("explanation", parseExplanationEvent, (event) => setDecisions(explain(event)));
    on("decision", parseDecisionView, (decision) =>
      setDecisions((current) => {
        const { selected: account } = latest.current;
        if (decision.mandate && account && decision.mandate !== account.mandateId) return current;
        if (current.some(({ id }) => id === decision.id)) return current;
        return [decision, ...current].slice(0, MAX_DECISIONS);
      }),
    );
    on("tick", parseFeedView, (feed) => {
      const { selected: account } = latest.current;
      const point = {
        at: feed.observedAt,
        price: price18ToNumber(feed.price),
        worth: account && account.lifecycle !== "Unwound" ? tokenAmountToNumber(account.equity) : null,
        scenario: feed.source === "scenario" ? (feed.scenario ?? "scenario") : null,
      };
      setPoints((current) => [...current, point].slice(-MAX_POINTS));
    });
    return () => {
      active = false;
      events.close();
    };
  }, []);

  const refreshMeta = useCallback(() => {
    fetchConsoleMeta().then(setMeta, () => undefined);
  }, []);

  // Balances and addresses only change with an owner or a transaction.
  const owner = state?.owner?.address;
  const transactions = state?.txs.length;
  useEffect(refreshMeta, [refreshMeta, owner, transactions]);

  useEffect(() => {
    let active = true;
    setPoints([]);
    fetchDecisions(selectedId ?? undefined, MAX_DECISIONS).then(
      (rows) => active && setDecisions(rows),
      () => undefined,
    );
    return () => {
      active = false;
    };
  }, [selectedId]);

  return {
    state,
    meta,
    options,
    decisions,
    points,
    selected,
    connected,
    loadError,
    setState,
    refreshMeta,
    select: setChosen,
    applyExplanation: (event: ExplanationEventView) => setDecisions(explain(event)),
  };
}

export type ConsoleData = ReturnType<typeof useConsole>;
