import { nameOf } from "@/app/account-words";
import { useOwner } from "@/app/context";
import { go } from "@/app/route";
import { Command, CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList, CommandShortcut } from "@/components/ui/command";
import { shortUsd, usd } from "@/lib/money";
import { useWhyNot } from "@/terminal/bottom-bar";
import { keyOf } from "@/app/status";
import { DETAILS_KEY, MONEY_KEYS, TAB_KEYS, TOUR_KEY } from "@/terminal/keys";
import { useTerminal, type WindowName } from "@/terminal/terminal-context";
import { useStatus } from "@/terminal/use-status";

const TOO_MUCH = 2.5;

/** Everything the terminal can do, in one list to search. What does not apply says why. */
export function Commands({ open, onOpenChange }: { readonly open: boolean; readonly onOpenChange: (open: boolean) => void }) {
  const { store, view, live } = useOwner();
  const { show, act, tour, send } = useTerminal();
  const { status: { step, more }, drills } = useStatus();
  const ways = [step, ...more].filter((way) => way.act !== null && !drills.some(({ action }) => action === way.act));
  const { accounts: { all, current }, busy, state, options } = view;
  const scripted = state?.feed?.source === "scenario";
  const tooMuch = Math.round((current?.limit ?? 20) * TOO_MUCH);
  const openAccount = current !== null && current.status !== "closed";
  const run = (work: () => unknown) => () => {
    onOpenChange(false);
    work();
  };

  return (
    <CommandDialog open={open} onOpenChange={onOpenChange} title="Commands" description="Search for something to do" className="sm:max-w-xl">
      <Command loop>
        <CommandInput placeholder="Type a command" />
        <CommandList>
          <CommandEmpty>No command has that name.</CommandEmpty>
          {ways.length > 0 && (
            <CommandGroup heading="What to do next">
              {ways.map(({ label, act: what, key }) => (
                <CommandItem key={label} value={label} disabled={busy !== null} onSelect={run(() => what && act(what))}>
                  {label}
                  <CommandShortcut>{key ?? ""}</CommandShortcut>
                </CommandItem>
              ))}
            </CommandGroup>
          )}
          <CommandGroup heading="Safety tests">
            {drills.map(({ label, action, why }) => (
              <CommandItem key={action} value={label} disabled={why !== null} onSelect={run(() => act(action))}>
                {label}
                <CommandShortcut>{why ?? keyOf(action, live) ?? ""}</CommandShortcut>
              </CommandItem>
            ))}
            {["20.00", "20.01"].map((amount) => (
              <CommandItem key={amount} value={`Ask the contract for ${amount}`} onSelect={run(() => { go("dashboard"); send(amount); })}>
                Ask the contract for ${amount}
              </CommandItem>
            ))}
            <CommandItem disabled={!openAccount || busy !== null} onSelect={run(() => { go("journal"); void store.askForTooMuch(tooMuch); })}>
              Send a {shortUsd(tooMuch)} trade past the agent’s own checks
              <CommandShortcut>{live ? "real testnet trade" : "practice contract"}</CommandShortcut>
            </CommandItem>
            <CommandItem disabled={busy !== null || !state} onSelect={run(() => { go("dashboard"); void store.rally(); })}>
              Raise the price 3%
            </CommandItem>
            <CommandItem disabled={busy !== null || !scripted} onSelect={run(() => { go("dashboard"); void store.livePrice(); })}>
              Go back to the live price
              <CommandShortcut>{scripted ? "" : "it is live"}</CommandShortcut>
            </CommandItem>
          </CommandGroup>
          <CommandGroup heading="Your money">
            {MONEY_KEYS.map(({ key, name, command }) =>
              command.kind === "window" && <MoneyCommand key={key} letter={key} name={name} window={command.window} onSelect={run(() => show(command.window))} />)}
            <CommandItem disabled={busy !== null || !current || current.status === "trading" || !openAccount} onSelect={run(() => { go("dashboard"); void store.again(); })}>
              Start this agent again
            </CommandItem>
          </CommandGroup>
          <CommandGroup heading="Go to">
            {TAB_KEYS.map(({ key, name, command }) => (
              <CommandItem key={key} value={`Go to ${name}`} onSelect={run(() => command.kind === "tab" && go(command.tab))}>
                {name}
                <CommandShortcut>{key}</CommandShortcut>
              </CommandItem>
            ))}
            <CommandItem disabled={!current} onSelect={() => show("details")}>
              Details of this agent
              <CommandShortcut>{DETAILS_KEY.key}</CommandShortcut>
            </CommandItem>
            <CommandItem value="Tour of the terminal" onSelect={run(tour)}>
              Take the tour
              <CommandShortcut>{TOUR_KEY.key}</CommandShortcut>
            </CommandItem>
            <CommandItem value="Keys help" onSelect={() => show("keys")}>
              Keys
              <CommandShortcut>?</CommandShortcut>
            </CommandItem>
          </CommandGroup>
          {all.length > 1 && (
            <CommandGroup heading="Agents">
              {all.map((account) => (
                <CommandItem key={account.id} value={`Show ${nameOf(account, options)} ${account.id}`} disabled={account.id === current?.id} onSelect={run(() => store.choose(account.id))}>
                  Show {nameOf(account, options)}
                  <CommandShortcut>{account.id === current?.id ? "on screen" : account.status === "closed" ? "closed" : usd(account.worth)}</CommandShortcut>
                </CommandItem>
              ))}
            </CommandGroup>
          )}
        </CommandList>
      </Command>
    </CommandDialog>
  );
}

interface MoneyCommandProps {
  readonly letter: string;
  readonly name: string;
  readonly window: WindowName;
  readonly onSelect: () => void;
}

function MoneyCommand({ letter, name, window, onSelect }: MoneyCommandProps) {
  const why = useWhyNot(window);
  return (
    <CommandItem value={name} disabled={why !== null} onSelect={onSelect}>
      {name}
      <CommandShortcut>{why ? "" : letter}</CommandShortcut>
    </CommandItem>
  );
}
