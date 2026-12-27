import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { OwnerContext, useOwner } from "@/app/context";
import { actFor, type Act, type StatusReader } from "@/app/status";
import { TOO_MUCH } from "@/app/ask";
import type { OwnerStore } from "@/app/owner-store";
import { go, TABS, useTab, type Tab } from "@/app/route";
import { Alert, AlertAction, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent } from "@/components/ui/tabs";
import { tokenAmountToNumber } from "@/lib/units";
import { join } from "@/market/candles";
import type { MarketStore } from "@/market/market-store";
import { Dashboard } from "@/tabs/dashboard/dashboard";
import { TourHost } from "@/tour/tour-host";
import { placeOf } from "./next-step";
import { BottomBar, useWhyNot } from "./bottom-bar";
import { Boundary } from "./boundary";
import { TopFailure } from "./failure";
import { holds } from "./failure-place";
import { commandFor, isTyping } from "./keys";
import { TerminalContext, useTerminal, type WindowName } from "./terminal-context";
import { TopBar } from "./top-bar";
import { usePrompt } from "./use-prompt";
import { useStatus } from "./use-status";
import { useStore } from "./use-store";

const loadStrategy = () => import("@/tabs/strategy/strategy");
const loadJournal = () => import("@/tabs/journal/journal");
const loadContract = () => import("@/tabs/contract/contract");
const loadWindows = () => import("@/windows/windows");
const loadClosing = () => import("@/tabs/dashboard/closing-evidence");
const loadAskForm = () => import("@/tabs/dashboard/ask-form");
const Windows = lazy(loadWindows);

const SCREENS: Readonly<Record<Tab, React.ComponentType>> = {
  dashboard: Dashboard,
  strategy: lazy(loadStrategy),
  journal: lazy(loadJournal),
  contract: lazy(loadContract),
};
/** By then the first screen is up and the agent has started. */
const LOAD_THE_REST_MS = 2_500;

interface TerminalProps {
  readonly store: OwnerStore;
  readonly read: StatusReader;
  readonly market: MarketStore;
}

export function Terminal({ store, read, market: marketStore }: TerminalProps) {
  const view = useStore(store);
  const market = useStore(marketStore);
  const live = view.state?.runMode === "live";
  const balance = view.meta?.ownerUsdcBalance ?? null;
  const wallet = balance === null ? null : Math.floor(tokenAmountToNumber(balance) * 100) / 100;
  const owner = useMemo(() => ({ store, view, read, live, wallet }), [store, view, read, live, wallet]);
  const candles = useMemo(() => join(market.past, view.prices), [market.past, view.prices]);

  const [open, setOpen] = useState<WindowName | null>(null);
  // The windows load with the first one that opens, and stay so that they can close with their words in them.
  const [used, setUsed] = useState(false);
  const show = useCallback((window: WindowName | null) => {
    if (window) setUsed(true);
    setOpen((now) => (now && holds(now, store.getView().busy) ? now : window));
  }, [store]);
  const close = useCallback((window: WindowName) => setOpen((now) => (now === window ? null : now)), []);

  const { typed, type, send, editing, edit } = usePrompt(store, view.ask);
  const act = useCallback((what: Act) => {
    go(placeOf(what));
    const run: Partial<Readonly<Record<Act, () => unknown>>> = {
      break: () => send(TOO_MUCH.toFixed(2)),
      "ask-again": () => send(),
      crash: store.crash,
      restart: store.again,
      kill: store.silence,
      // On testnet the fee is real money to this account, so that asks first.
      close: () => (live ? show("close") : store.closeAsPasserBy()),
      start: store.startDemo,
      withdraw: () => show("withdraw"),
      add: () => show("add"),
      retry: store.begin,
      seen: store.dropPayout,
    };
    if (what !== "break" && what !== "ask-again") edit(false);
    run[what]?.();
  }, [store, send, edit, live, show]);

  const [line, setLine] = useState<string | null>(null);
  const showLine = useCallback((id: string | null) => {
    setLine(id);
    if (id) go("journal");
  }, []);

  const [touring, setTouring] = useState(false);
  const tour = useCallback(() => {
    go("dashboard");
    setOpen(null);
    setTouring(true);
  }, []);
  const endTour = useCallback(() => setTouring(false), []);

  useEffect(() => {
    const timer = setTimeout(() => {
      for (const load of [loadAskForm, loadClosing, loadWindows, loadStrategy, loadJournal, loadContract]) void load().catch(() => undefined);
    }, LOAD_THE_REST_MS);
    return () => clearTimeout(timer);
  }, []);

  const controls = useMemo(
    () => ({ market, readHours: marketStore.readHours, candles, open, show, close, act, tour, touring, endTour, typed, type, editing, edit, send, line, showLine }),
    [market, marketStore, candles, open, show, close, act, tour, touring, endTour, typed, type, editing, edit, send, line, showLine],
  );
  return (
    <OwnerContext value={owner}>
      <TerminalContext value={controls}>
        <Screen />
        <Keyboard />
        <TourHost />
        <Boundary>
          <Suspense fallback={null}>{used && <Windows />}</Suspense>
        </Boundary>
      </TerminalContext>
    </OwnerContext>
  );
}

function Screen() {
  const tab = useTab();
  useEffect(() => {
    scrollTo(0, 0);
  }, [tab]);
  return (
    <Tabs value={tab} onValueChange={(next) => go(next as Tab)} className="terminal">
      <TopBar />
      <div className="flex flex-col gap-2.5 px-3 pt-3 lg:px-6 lg:max-xl:px-4 empty:hidden">
        {tab !== "dashboard" && <Offline />}
        <TopFailure />
      </div>
      {TABS.map((name) => {
        const Body = SCREENS[name];
        return (
          <TabsContent key={name} value={name} className="px-3 py-3 lg:px-6 lg:py-5 lg:max-xl:px-4 short:py-3">
            <Boundary>
              <Suspense fallback={<Skeleton className="h-full min-h-96 w-full" />}>
                <Body />
              </Suspense>
            </Boundary>
          </TabsContent>
        );
      })}
      <BottomBar />
    </Tabs>
  );
}

function Offline() {
  const { store, view } = useOwner();
  if (!view.offline) return null;
  return (
    <Alert variant="destructive">
      <AlertTitle>The agent isn’t answering.</AlertTitle>
      <AlertDescription>{view.offline} You can still ask the contract.</AlertDescription>
      <AlertAction>
        <Button size="sm" onClick={() => void store.begin()}>Try again</Button>
      </AlertAction>
    </Alert>
  );
}

/** Listens for the single-letter keys, everywhere but in a field or behind a window. A key does what a button in sight would. */
function Keyboard() {
  const { show, act, tour, touring } = useTerminal();
  const { status, drills } = useStatus();
  const { view: { busy, accounts: { current } }, live } = useOwner();
  const onScreen = useTab() === "dashboard";
  const why: Partial<Readonly<Record<WindowName, string | null>>> = {
    withdraw: useWhyNot("withdraw"), limit: useWhyNot("limit"), add: useWhyNot("add"), stop: useWhyNot("stop"),
    details: current ? null : "There is no agent yet.",
  };
  useEffect(() => {
    const press = (event: KeyboardEvent) => {
      const covered = touring || document.querySelector("[data-slot=dialog-content]") !== null;
      const command = commandFor(event, { typing: isTyping(event.target), covered });
      if (!command) return;
      event.preventDefault();
      if (command.kind === "tab") go(command.tab);
      else if (command.kind === "tour") tour();
      else if (command.kind === "window") {
        if (!why[command.window]) show(command.window);
      } else {
        const what = onScreen ? actFor(command.key, status, drills, live) : null;
        if (what && (what === "break" || busy === null)) act(what);
      }
    };
    addEventListener("keydown", press);
    return () => removeEventListener("keydown", press);
  });
  return null;
}
