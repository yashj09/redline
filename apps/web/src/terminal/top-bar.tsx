import { ChartCandlestickIcon, LayersIcon, ScrollTextIcon, ShieldIcon, type LucideIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useOwner } from "@/app/context";
import { HOSTED } from "@/lib/build";
import { useTerminal } from "./terminal-context";
import type { Tab } from "@/app/route";

const TABS: readonly { readonly tab: Tab; readonly name: string; readonly Icon: LucideIcon }[] = [
  { tab: "dashboard", name: "Dashboard", Icon: ChartCandlestickIcon },
  { tab: "strategy", name: "Strategy", Icon: LayersIcon },
  { tab: "journal", name: "Journal", Icon: ScrollTextIcon },
  { tab: "contract", name: "Contract", Icon: ShieldIcon },
];

/** The four tabs, along the top of a screen and along the bottom of a phone. */
export function TopBar() {
  const { view, live } = useOwner();
  const { tour } = useTerminal();
  const { state, connected, offline } = view;
  const speed = state?.clockSpeed ?? (HOSTED ? 10 : 1);
  return (
    <header className="grid h-11 shrink-0 grid-cols-[1fr_auto] items-stretch border-b bg-card px-3.5 md:grid-cols-[1fr_auto_1fr]">
      <TabsList
        variant="line"
        activateOnFocus={false}
        aria-label="Parts of the terminal"
        className="justify-self-start max-md:fixed max-md:inset-x-0 max-md:bottom-0 max-md:z-40 max-md:h-[calc(58px+env(safe-area-inset-bottom))] max-md:w-full max-md:border-t max-md:bg-card max-md:pb-[env(safe-area-inset-bottom)]"
      >
        {TABS.map(({ tab, name, Icon }) => (
          <TabsTrigger key={tab} value={tab} className="max-md:flex-col max-md:gap-0.5 max-md:border-t-2 max-md:border-b-0 max-md:px-1 max-md:text-xs">
            <Icon aria-hidden="true" className="md:hidden" />
            {name}
          </TabsTrigger>
        ))}
      </TabsList>
      <p className="self-center truncate text-muted-foreground">
        <b className="font-bold tracking-[0.06em] text-line">REDLINE</b>
        <span className="ml-3 max-xl:hidden">Autonomous Trading Terminal for Stellar</span>
      </p>
      <div className="flex items-center gap-4 self-center justify-self-end whitespace-nowrap text-muted-foreground">
        {!connected && !offline && (
          <span role="status" className="flex items-center gap-1.5 text-brake">
            <Spinner /> reconnecting
          </span>
        )}
        {speed > 1 && <span className="max-sm:hidden">agent clock {speed}x</span>}
        <Button variant="quiet" size="inline" className="md:hidden" onClick={tour}>Tour</Button>
        {live ? <Badge variant="testnet">TESTNET</Badge> : <Badge variant="practice">PRACTICE MONEY</Badge>}
      </div>
    </header>
  );
}
