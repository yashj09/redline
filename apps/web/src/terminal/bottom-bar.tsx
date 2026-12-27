import { whyNot, type OwnerAction } from "@/app/where";
import { useOwner } from "@/app/context";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { cn } from "@/lib/utils";
import { MONEY_KEYS, TOUR_KEY, type KeyBinding } from "./keys";
import { useTerminal, type WindowName } from "./terminal-context";

const isMoney = (window: WindowName): window is WindowName & OwnerAction => ["withdraw", "limit", "add", "stop"].includes(window);

/** Why a window has nothing to do for the agent on screen. */
export function useWhyNot(window: WindowName): string | null {
  const { view, live } = useOwner();
  const { current } = view.accounts;
  if (!isMoney(window)) return null;
  return whyNot(window, { current, live, closing: view.busy === "take" || view.payout?.id === current?.id });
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
      className={cn("gap-2 text-xs", className)}
      onClick={() => {
        if (command.kind === "window") show(command.window);
        if (command.kind === "tour") tour();
      }}
    >
      <Kbd>{key === "ctrl+k" ? PALETTE : key}</Kbd>
      {name}
    </Button>
  );
}

const PALETTE = /Mac|iP/.test(navigator.platform) ? "\u2318K" : "Ctrl K";
const COMMANDS: KeyBinding = { key: "ctrl+k", name: "Commands", command: { kind: "window", window: "commands" } };
const KEYS: KeyBinding = { key: "?", name: "Keys", command: { kind: "window", window: "keys" } };

/** What an owner can do to their money, and the ways to find everything else. */
export function BottomBar() {
  return (
    <footer className="flex h-10 shrink-0 items-center gap-6 border-t bg-card px-6 whitespace-nowrap max-lg:hidden max-xl:px-4 short:h-9">
      {MONEY_KEYS.map((binding) => <KeyButton key={binding.key} binding={binding} />)}
      <span className="ml-auto flex items-center gap-6">
        <KeyButton binding={TOUR_KEY} />
        <KeyButton binding={KEYS} />
        <KeyButton binding={COMMANDS} />
      </span>
    </footer>
  );
}
