import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { OwnerContext, useOwner } from "@/app/context";
import { keyDrill, needsOwnerFirst, type DrillAction } from "@/app/drills";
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
import { BottomBar, useWhyNot } from "./bottom-bar";
import { Boundary } from "./boundary";
import { TopFailure } from "./failure";
import { holds } from "./failure-place";
import { Headline } from "./headline";
import { commandFor, isTyping } from "./keys";
import { TerminalContext, useTerminal, type WindowName } from "./terminal-context";
import { Ticker } from "./ticker";
import { TopBar } from "./top-bar";
import { useDrills } from "./use-drills";
import { usePrompt } from "./use-prompt";
import { useStore } from "./use-store";

const loadStrategy = () => import("@/tabs/strategy/strategy");
const loadJournal = () => import("@/tabs/journal/journal");
const loadContract = () => import("@/tabs/contract/contract");
const loadWindows = () => import("@/windows/windows");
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
  readonly market: MarketStore;
}

export function Terminal({ store, market: marketStore }: TerminalProps) {
  const view = useStore(store);
  const market = useStore(marketStore);
  const live = view.state?.runMode === "live";
  const balance = view.meta?.ownerUsdcBalance ?? null;
  const wallet = balance === null ? null : Math.floor(tokenAmountToNumber(balance) * 100) / 100;
  const owner = useMemo(() => ({ store, view, live, wallet }), [store, view, live, wallet]);
  const candles = useMemo(() => join(market.past, view.prices), [market.past, view.prices]);

  const [open, setOpen] = useState<WindowName | null>(null);
  // The windows load with the first one that opens, and stay so that they can close with their words in them.
  const [used, setUsed] = useState(false);
  const show = useCallback((window: WindowName | null) => {
    if (window) setUsed(true);
    setOpen((now) => (now && holds(now, store.getView().busy) ? now : window));
  }, [store]);
  const close = useCallback((window: WindowName) => setOpen((now) => (now === window ? null : now)), []);

  const { typed, type, send, breakLimit } = usePrompt(store);
  const drill = useCallback((action: DrillAction) => {
    go(action === "setup" ? "strategy" : action === "loan" ? "contract" : "dashboard");
    const run: Readonly<Record<DrillAction, () => unknown>> = {
      break: breakLimit,
      crash: store.crash,
      restart: store.again,
      kill: store.silence,
      // On testnet the fee is real money to this account, so that asks first.
      close: () => (live ? show("close") : store.closeAsPasserBy()),
      start: store.startDemo,
      setup: () => undefined,
      loan: () => undefined,
    };
    run[action]();
  }, [store, breakLimit, live, show]);

  const [touring, setTouring] = useState(false);
  const tour = useCallback(() => {
    go("dashboard");
    setOpen(null);
    setTouring(true);
  }, []);
  const endTour = useCallback(() => setTouring(false), []);

  useEffect(() => {
    const timer = setTimeout(() => {
      for (const load of [loadWindows, loadStrategy, loadJournal, loadContract]) void load().catch(() => undefined);
    }, LOAD_THE_REST_MS);
    return () => clearTimeout(timer);
  }, []);

  const controls = useMemo(
    () => ({ market, readHours: marketStore.readHours, candles, open, show, close, drill, tour, touring, endTour, typed, type, send }),
    [market, marketStore, candles, open, show, close, drill, tour, touring, endTour, typed, type, send],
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
      <Ticker />
      <div className="flex flex-col gap-2.5 max-md:px-3 empty:hidden">
        <Offline />
        {tab === "dashboard" && <Headline />}
        <TopFailure className="md:mx-3.5 md:w-auto" />
      </div>
      {TABS.map((name) => {
        const Body = SCREENS[name];
        return (
          <TabsContent key={name} value={name} className="max-md:px-3 md:px-3.5">
            {name !== "dashboard" && <h1 className="sr-only">{name}</h1>}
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
    <Alert variant="destructive" className="md:mx-3.5 md:w-auto">
      <AlertTitle>The agent isn’t answering.</AlertTitle>
      <AlertDescription>{view.offline} You can still ask the contract.</AlertDescription>
      <AlertAction>
        <Button variant="next" size="sm" onClick={() => void store.begin()}>Try again</Button>
      </AlertAction>
    </Alert>
  );
}

/** Listens for the single-letter keys, everywhere but in a field or behind a window. A key does what a button in sight would. */
function Keyboard() {
  const { show, drill, tour, touring } = useTerminal();
  const { drills } = useDrills();
  const { view, live } = useOwner();
  const { current } = view.accounts;
  const onScreen = useTab() === "dashboard" && !(current && needsOwnerFirst(current));
  const why = {
    withdraw: useWhyNot("withdraw"), limit: useWhyNot("limit"), add: useWhyNot("add"), stop: useWhyNot("stop"), close: useWhyNot("close"), commands: null, keys: null,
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
        if (why[command.window] === null) show(command.window);
      } else {
        const action = keyDrill(command.place, drills, { live, onScreen });
        if (action) drill(action);
      }
    };
    addEventListener("keydown", press);
    return () => removeEventListener("keydown", press);
  });
  return null;
}
