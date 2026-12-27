import { whyNot, type OwnerAction } from "@/app/where";
import { useOwner } from "@/app/context";
import { go } from "@/app/route";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { cn } from "@/lib/utils";
import { MONEY_KEYS, TAB_KEYS, TOUR_KEY, type KeyBinding } from "./keys";
import { useTerminal, type WindowName } from "./terminal-context";

/** Why a window has nothing to do for the agent on screen. */
export function useWhyNot(window: WindowName): string | null {
  const { view, live } = useOwner();
  const { current } = view.accounts;
  if (window === "commands" || window === "keys" || window === "close") return null;
  return whyNot(window satisfies OwnerAction, { current, live, closing: view.busy === "take" || view.payout?.id === current?.id });
}

function KeyButton({ binding: { key, name, command }, className }: { readonly binding: KeyBinding; readonly className?: string }) {
  const { show, tour } = useTerminal();
  const why = useWhyNot(command.kind === "window" ? command.window : "keys");
  return (
    <Button
      variant="quiet"
      size="inline"
      disabled={why !== null}
      title={why ?? undefined}
      aria-keyshortcuts={key}
      className={cn("gap-1.5", className)}
      onClick={() => {
        if (command.kind === "tab") go(command.tab);
        if (command.kind === "window") show(command.window);
        if (command.kind === "tour") tour();
      }}
    >
      <Kbd variant="letter">{key === "ctrl+k" ? "^k" : key}</Kbd>
      {name}
    </Button>
  );
}

const COMMANDS: KeyBinding = { key: "ctrl+k", name: "Commands", command: { kind: "window", window: "commands" } };
const KEYS: KeyBinding = { key: "?", name: "Keys", command: { kind: "window", window: "keys" } };

/** Every key that works everywhere, and each one is a button too. */
export function BottomBar() {
  return (
    <footer className="flex h-8 shrink-0 items-center gap-5 bg-secondary px-3.5 whitespace-nowrap max-md:hidden xl:gap-5.5">
      {TAB_KEYS.map((binding) => <KeyButton key={binding.key} binding={binding} className="max-lg:hidden" />)}
      {MONEY_KEYS.map((binding) => <KeyButton key={binding.key} binding={binding} />)}
      <span className="ml-auto flex items-center gap-5">
        <KeyButton binding={TOUR_KEY} />
        <KeyButton binding={KEYS} />
        <KeyButton binding={COMMANDS} />
      </span>
    </footer>
  );
}
