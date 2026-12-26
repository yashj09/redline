import { useEffect, useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { tokenAmountToNumber } from "@/lib/wire";
import { AddMoney } from "./add-money";
import { Attention } from "./attention";
import { OwnerContext, useOwner } from "./context";
import { History } from "./history/history-screen";
import { Home } from "./home";
import { Loan } from "./loan/loan";
import { MoneySheet } from "./money-sheet";
import { OwnerStore } from "./owner-store";
import { RouteLink } from "./parts";
import { go, type Route } from "./route";
import { Change } from "./setup/change";
import { Setup } from "./setup/setup";
import { Taken } from "./taken";
import { Withdraw } from "./withdraw";

let store: OwnerStore | null = null;

interface OwnerAppProps {
  readonly route: Route;
  /** The opening page is still starting its agent, so an empty list is not the last word. */
  readonly arriving: () => boolean;
}

export default function OwnerApp({ route, arriving }: OwnerAppProps) {
  store ??= new OwnerStore();
  const view = useSyncExternalStore(store.subscribe, store.getView);
  const live = view.state?.runMode === "live";
  const balance = view.meta?.ownerUsdcBalance ?? null;
  const wallet = balance === null ? null : Math.floor(tokenAmountToNumber(balance) * 100) / 100;

  return (
    <OwnerContext value={{ store, view, live, wallet }}>
      <div className="app text-read tabular-nums">
        <Header route={route} />
        {view.offline ? <Offline /> : !view.state ? <Loading /> : <Screen route={route} arriving={arriving} />}
      </div>
    </OwnerContext>
  );
}

function Header({ route }: { readonly route: Route }) {
  const { view, live } = useOwner();
  const { state, accounts, connected } = view;
  const away = route !== "home" && accounts.current !== null && (route !== "attention" || accounts.open.length > 1);
  return (
    <header className="flex h-(--head) items-center justify-between px-gutter text-note font-[550]">
      <a href={live ? "#home" : "#"} className="py-2.5 text-read font-extrabold tracking-[-0.035em]">
        Redline
      </a>
      <nav className="flex items-center gap-5 md:gap-7">
        {!connected && (
          <span role="status" className="flex items-center gap-1.5 text-muted-foreground">
            <Spinner /> Reconnecting
          </span>
        )}
        {away && <RouteLink to="home">Home</RouteLink>}
        {state && <MoneySheet />}
      </nav>
    </header>
  );
}

const NEEDS_AGENT: ReadonlySet<Route> = new Set([
  "home", "change", "change/how", "change/review", "add", "history", "attention", "withdraw", "loan",
]);
/** These do nothing for an agent whose account is closed. */
const NEEDS_OPEN: ReadonlySet<Route> = new Set(["change", "change/how", "change/review", "add", "attention", "loan"]);

function Screen({ route, arriving }: OwnerAppProps) {
  const { view, live } = useOwner();
  const { current } = view.accounts;
  const closed = current?.status === "closed";
  const missing = NEEDS_AGENT.has(route) && !current;
  const closing = view.busy === "take" || view.payout?.id === current?.id;
  const away =
    (closed && (NEEDS_OPEN.has(route) || (route === "withdraw" && !closing))) || (route === "loan" && !live);
  const waiting = missing && arriving();

  useEffect(() => {
    if (missing && !waiting) go("setup", { replace: true });
    else if (away) go("home", { replace: true });
  }, [missing, waiting, away]);

  if (missing || away) return <Loading />;
  if (route.startsWith("setup")) return <Setup route={route} />;
  if (route.startsWith("change")) return <Change key={current!.id} route={route} />;
  switch (route) {
    case "add":
      return <AddMoney />;
    case "history":
      return <History key={current!.id} />;
    case "attention":
      return <Attention />;
    case "withdraw":
      return <Withdraw />;
    case "withdraw/done":
      return <Taken />;
    case "loan":
      return <Loan />;
    default:
      return <Home />;
  }
}

function Loading() {
  return (
    <main className="flex min-h-[60svh] items-center px-gutter text-muted-foreground">
      <p role="status" className="flex items-center gap-2">
        <Spinner /> Finding your agent
      </p>
    </main>
  );
}

function Offline() {
  const { store: owner, view } = useOwner();
  return (
    <main className="flex min-h-[70svh] flex-col items-start justify-center gap-5 px-gutter">
      <h1 className="text-headline text-balance">The agent isn’t answering.</h1>
      <p>{view.offline}</p>
      <Button size="go" onClick={() => void owner.load()}>
        Try again
      </Button>
    </main>
  );
}
