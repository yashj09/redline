import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetClose, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { HOSTED } from "@/lib/build";
import { shortUsd, usd } from "@/stage/money";
import type { Account } from "./account";
import { Contracts } from "./contracts";
import { useOwner } from "./context";
import { ActionBar, Choice, Failure } from "./parts";
import { go, type Route } from "./route";
import { YourAgents } from "./your-agents";
import { YourWallet } from "./your-wallet";

const TOO_MUCH = 2.5;

/** Says what is real, and holds the ways to test it. */
export function MoneySheet() {
  const { store, view, live } = useOwner();
  const [open, setOpen] = useState(false);
  const { current } = view.accounts;
  const testable = current && current.status !== "closed" ? current : null;
  const scenario = view.state?.feed?.source === "scenario";
  const busy = view.busy !== null;

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger render={<Button variant="link" size="inline" className="my-0" />}>
        {live ? "Testnet" : "Practice money"}
      </SheetTrigger>
      <SheetContent>
        <SheetHeader>
          <SheetTitle>{live ? "This is testnet." : "This is practice."}</SheetTitle>
          <SheetDescription>
            {live
              ? "The contracts and the transactions are real. The money is test money, with no value. The price is live until you script it here, and the trades that causes are real testnet trades."
              : "The money isn\u2019t real. The price starts from the live one, then follows a script. So it\u2019s safe to see what happens when things go wrong."}
          </SheetDescription>
          {!live && (
            <p className="text-note text-muted-foreground">
              {HOSTED ? "Reloading clears this." : "It lasts until you stop the local agent."}
            </p>
          )}
        </SheetHeader>
        {testable && <Levers account={testable} onDone={() => setOpen(false)} />}
        <Failure view={view} tasks={["crash", "rally", "live-price", "too-much", "silence", "passer-by", "connect-demo", "connect-wallet"]} />
        <p className="flex flex-wrap gap-x-6 text-note">
          <Button variant="link" size="inline" disabled={busy} onClick={() => void store.rally()}>
            Raise the price 3%
          </Button>
          <Button variant="link" size="inline" disabled={busy || !scenario} onClick={() => void store.livePrice()}>
            {scenario ? "Back to the live price" : "The price is live"}
          </Button>
        </p>
        {live && <YourWallet />}
        <YourAgents onShow={() => setOpen(false)} />
        <Contracts />
        <SheetFooter>
          <SheetClose render={<Button variant="link" size="inline" className="my-0" />}>Close</SheetClose>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}

function Levers({ account, onDone }: { readonly account: Account; readonly onDone: () => void }) {
  const { store, view, live } = useOwner();
  const { inMarket, limit, status, row, silenceAllowed, fee } = account;
  const busy = view.busy !== null;
  const speed = view.state?.clockSpeed ?? 1;
  const working = status === "trading";
  const checksIn = row.heartbeat.sending && row.agentRunning;
  const tooMuch = Math.round(limit * TOO_MUCH);
  const act = async (work: () => Promise<boolean>, next: Route) => {
    if (!(await work())) return;
    onDone();
    go(next);
  };

  return (
    <ActionBar layout="column" aria-label="Test it">
      <Choice
        disabled={busy || !working || inMarket === 0}
        running={view.busy === "crash"}
        note={!working ? "It isn\u2019t trading right now." : inMarket === 0 ? "It needs a trade open first." : "XLM falls 6% at once, then on to 15%."}
        onClick={() => void act(store.crash, "home")}
      >
        Crash the price
      </Choice>
      <Choice
        disabled={busy}
        running={view.busy === "too-much"}
        note={`Sends a ${shortUsd(tooMuch)} trade past the agent\u2019s own checks.`}
        onClick={() => void act(() => store.askForTooMuch(tooMuch), "history")}
      >
        Ask for too much
      </Choice>
      <Choice
        disabled={busy || !checksIn}
        running={view.busy === "silence"}
        note={checksIn
          ? `After ${silenceAllowed} seconds of silence${speed > 1 ? ` (${Math.round(silenceAllowed / speed)} here)` : ""}, anyone can close it.`
          : "It has already stopped checking in."}
        onClick={() => void act(store.silence, "home")}
      >
        Stop its check-ins
      </Choice>
      <Choice
        disabled={busy || !row.unwindable}
        running={view.busy === "passer-by"}
        note={row.unwindable ? `The money goes back to you, less a ${usd(fee)} thank-you fee.` : "Only once it has been silent too long."}
        onClick={() => void act(store.closeAsPasserBy, "withdraw/done")}
      >
        Close it as a passer-by
      </Choice>
    </ActionBar>
  );
}
