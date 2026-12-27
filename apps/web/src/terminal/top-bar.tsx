import { ChartCandlestickIcon, ClockIcon, MenuIcon, NotebookTextIcon, ShieldCheckIcon, SlidersHorizontalIcon, type LucideIcon } from "lucide-react";
import { useOwner } from "@/app/context";
import type { Tab } from "@/app/route";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { TabsList, TabsTrigger } from "@/components/ui/tabs";
import { HOSTED } from "@/lib/build";
import { useTerminal } from "./terminal-context";

const TABS: readonly { readonly tab: Tab; readonly name: string; readonly Icon: LucideIcon }[] = [
  { tab: "dashboard", name: "Dashboard", Icon: ChartCandlestickIcon },
  { tab: "strategy", name: "Strategy", Icon: SlidersHorizontalIcon },
  { tab: "journal", name: "Journal", Icon: NotebookTextIcon },
  { tab: "contract", name: "Contract", Icon: ShieldCheckIcon },
];

/** The name, the four tabs, and whose money this is. On a phone the tabs are along the bottom. */
export function TopBar() {
  const { view, live } = useOwner();
  const { show } = useTerminal();
  const { state, connected, offline } = view;
  const speed = state?.clockSpeed ?? (HOSTED ? 10 : 1);
  return (
    <header className="flex h-14 shrink-0 items-center gap-6 border-b bg-card px-6 whitespace-nowrap max-lg:h-12 max-lg:gap-3 max-lg:px-3.5 lg:max-xl:gap-4 lg:max-xl:px-4 short:h-12">
      <p className="flex items-center gap-2.5 text-[1.125rem] leading-none font-extrabold tracking-[0.04em] max-lg:text-lg max-lg:font-extrabold">
        <span aria-hidden="true" className="h-4.5 w-1 bg-line" />
        REDLINE
      </p>
      <TabsList
        variant="line"
        activateOnFocus={false}
        aria-label="Parts of the terminal"
        className="self-stretch max-lg:fixed max-lg:inset-x-0 max-lg:bottom-0 max-lg:z-40 max-lg:h-[calc(58px+env(safe-area-inset-bottom))] max-lg:w-full max-lg:border-t max-lg:bg-card max-lg:pb-[env(safe-area-inset-bottom)]"
      >
        {TABS.map(({ tab, name, Icon }) => (
          <TabsTrigger key={tab} value={tab} className="px-3.5 lg:mx-1 max-lg:flex-col max-lg:gap-0.5 max-lg:border-t-2 max-lg:border-b-0 max-lg:px-1 max-lg:text-xs max-lg:data-active:text-primary">
            <Icon aria-hidden="true" />
            {name}
          </TabsTrigger>
        ))}
      </TabsList>
      <div className="ml-auto flex items-center gap-5 text-xs text-muted-foreground max-lg:gap-2">
        {!connected && !offline && (
          <span role="status" className="flex items-center gap-1.5 text-brake">
            <Spinner /> <span className="max-sm:sr-only">Reconnecting</span>
          </span>
        )}
        {speed > 1 && <span className="flex items-center gap-1.5 max-xl:hidden"><ClockIcon aria-hidden="true" className="size-3.5" /> Agent clock {speed}×</span>}
        <Badge variant={live ? "testnet" : "practice"}>
          <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />
          {live ? "Testnet" : "Practice money"}
        </Badge>
        <Button variant="ghost" size="icon-lg" className="-mr-2.5 lg:hidden" onClick={() => show("commands")}>
          <MenuIcon className="size-5" />
          <span className="sr-only">Commands</span>
        </Button>
      </div>
    </header>
  );
}
