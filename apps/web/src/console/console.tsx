import { useEffect, useRef, useState } from "react";
import { Alert, AlertAction, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { formatPrice18 } from "@/lib/wire";
import { SiteFooter } from "@/sections/site-footer";
import { AccountStrip } from "./account-strip";
import { AccountTab } from "./account-tab";
import { ContractsTab } from "./contracts-tab";
import { LendingTab } from "./lending-tab";
import { LogTab } from "./log-tab";
import { OwnerBar } from "./owner-bar";
import { RulesTab } from "./rules-tab";
import { TryTab } from "./try-tab";
import { useActions } from "./use-actions";
import { useConsole } from "./use-console";

type TabName = "rules" | "account" | "try" | "lending" | "log" | "contracts";

const TAB_LABELS: Readonly<Record<TabName, string>> = {
  rules: "Rules",
  account: "Account",
  try: "Test it",
  lending: "Lending",
  log: "Log",
  contracts: "Contracts",
};

/** The full tool. Live mode opens here, practice mode reaches it through Details. */
export default function Console() {
  const data = useConsole();
  const actions = useActions(data);
  const { state, meta, options, selected, connected, loadError, select } = data;
  const live = state?.runMode === "live";
  const [picked, setPicked] = useState<TabName | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => heading.current?.focus({ preventScroll: true }), []);

  const tab = picked ?? (live && selected ? "account" : "rules");
  const tabs: readonly TabName[] = [
    "rules",
    ...(selected ? (["account"] as const) : []),
    "try",
    ...(live && selected ? (["lending"] as const) : []),
    "log",
    "contracts",
  ];
  const scenario = state?.feed?.source === "scenario" ? (state.feed.scenario ?? "scenario") : null;
  const error = actions.error ?? loadError;

  return (
    <>
      <header className="flex h-15 items-center justify-between gap-6 px-gutter">
        <a href={live ? "#details" : "#"} className="text-2xl font-extrabold tracking-[-0.035em]">
          Redline
        </a>
        <p className="text-sm text-muted-foreground sm:text-[0.9375rem]">
          {state?.feed && (
            <>
              XLM <b className="font-semibold text-foreground tabular-nums">{formatPrice18(state.feed.price)}</b>{" "}
              <span className="max-sm:hidden">{scenario ? "scripted" : "live"}</span>
            </>
          )}
          {state && !connected && " Reconnecting\u2026"}
        </p>
      </header>

      <main className="px-gutter">
        <div className="grid items-end gap-x-12 gap-y-4 pt-10 pb-8 md:grid-cols-[minmax(0,1fr)_minmax(0,25rem)]">
          <h1 ref={heading} tabIndex={-1} className="text-display outline-none">
            {live ? "Run it on testnet." : "Details."}
          </h1>
          <p className="text-lede text-pretty">
            {live ? (
              "Real contracts and real testnet transactions. Every action here is signed by your owner or the agent."
            ) : (
              <>
                Everything here runs on practice money. With <code className="text-[0.9em]">pnpm demo:live</code> this page also
                connects a wallet, trades on testnet, and manages Blend loans.
              </>
            )}
          </p>
        </div>

        {!live && (
          <p className="pb-6">
            <a href="#" className="link font-semibold">
              Back to the stage
            </a>
          </p>
        )}

        {error && (
          <Alert variant="destructive" className="mb-6">
            <AlertTitle>That didn’t work</AlertTitle>
            <AlertDescription>{error}</AlertDescription>
            {actions.error && (
              <AlertAction>
                <Button size="xs" variant="ghost" onClick={actions.dismissError}>
                  Dismiss
                </Button>
              </AlertAction>
            )}
          </Alert>
        )}

        {!state ? (
          !loadError && <Skeleton className="h-120 w-full" />
        ) : (
          <>
            {live && <OwnerBar owner={state.owner} meta={meta} actions={actions} />}
            {selected && (
              <AccountStrip accounts={state.strategies} account={selected} options={options} onSelect={select} />
            )}
            <Tabs value={tab} onValueChange={(next) => setPicked(next as TabName)}>
              <div className="-mx-gutter overflow-x-auto px-gutter [scrollbar-width:none]">
                <TabsList variant="line">
                  {tabs.map((name) => (
                    <TabsTrigger key={name} value={name}>
                      {TAB_LABELS[name]}
                    </TabsTrigger>
                  ))}
                </TabsList>
              </div>
              <TabsContent value="rules">
                <RulesTab key={String(live)} data={data} actions={actions} live={live} onCreated={() => setPicked("account")} />
              </TabsContent>
              {selected && (
                <TabsContent value="account">
                  <AccountTab key={selected.mandateId} data={data} actions={actions} account={selected} />
                </TabsContent>
              )}
              <TabsContent value="try">
                <TryTab actions={actions} account={selected} scenario={scenario} live={live} />
              </TabsContent>
              {live && selected && (
                <TabsContent value="lending">
                  <LendingTab key={selected.mandateId} actions={actions} account={selected} owner={state.owner?.address ?? null} />
                </TabsContent>
              )}
              <TabsContent value="log">
                <LogTab data={data} actions={actions} />
              </TabsContent>
              <TabsContent value="contracts">
                <ContractsTab meta={meta} accounts={state.strategies} live={live} />
              </TabsContent>
            </Tabs>
          </>
        )}
      </main>
      <SiteFooter />
    </>
  );
}
