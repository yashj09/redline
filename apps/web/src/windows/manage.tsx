import type { Account } from "@/app/account";
import { nameOf } from "@/app/account-words";
import { useOwner } from "@/app/context";
import { Button } from "@/components/ui/button";
import { DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Kbd } from "@/components/ui/kbd";
import { useWhyNot } from "@/terminal/bottom-bar";
import { MONEY_KEYS } from "@/terminal/keys";
import { useTerminal, type WindowName } from "@/terminal/terminal-context";

const SAYS: Partial<Readonly<Record<WindowName, string>>> = {
  withdraw: "Some or all of it, to your wallet.",
  limit: "The most it can have in the market.",
  add: "From your wallet, to the agent.",
  stop: "It can\u2019t trade until you start it again.",
};

/** What only the owner can do with this account. */
export function Manage({ account }: { readonly account: Account }) {
  const { view } = useOwner();
  return (
    <>
      <DialogHeader>
        <DialogTitle>Manage {nameOf(account, view.options)}</DialogTitle>
        <DialogDescription>Only you can do these. The agent can’t.</DialogDescription>
      </DialogHeader>
      <div className="-my-2 flex flex-col">
        {MONEY_KEYS.map(({ key, name, command }) => command.kind === "window" && <Choice key={key} letter={key} name={name} window={command.window} />)}
      </div>
    </>
  );
}

function Choice({ letter, name, window }: { readonly letter: string; readonly name: string; readonly window: WindowName }) {
  const { show } = useTerminal();
  const why = useWhyNot(window);
  return (
    <Button variant="row" size="row" className="min-h-14 last:border-b-0" disabled={why !== null} onClick={() => show(window)}>
      <span className="flex flex-col">
        <b className={why === null ? "font-semibold text-foreground" : "font-semibold"}>{name}</b>
        <span className="text-xs text-muted-foreground">{why ?? SAYS[window]}</span>
      </span>
      <Kbd className="max-lg:hidden">{letter}</Kbd>
    </Button>
  );
}
