import { useRef } from "react";
import { useOwner } from "@/app/context";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { useTerminal, type WindowName } from "@/terminal/terminal-context";
import { AddMoney } from "./add-money";
import { Commands } from "./commands";
import { KeysHelp } from "./keys-help";
import { MoveLimit } from "./move-limit";
import { Stop } from "./stop";
import { Withdraw } from "./withdraw";

/** Every window that opens over the terminal, one at a time. */
export default function Windows() {
  const { open, show } = useTerminal();
  const { busy } = useOwner().view;
  // While it closes, a window keeps the words it had.
  const last = useRef<WindowName | null>(null);
  if (open && open !== "commands") last.current = open;
  return (
    <>
      <Commands open={open === "commands"} onOpenChange={(next) => show(next ? "commands" : null)} />
      <Dialog
        open={open !== null && open !== "commands"}
        // A window about money closes when someone says so, not when a click lands beside it.
        disablePointerDismissal={last.current !== "keys"}
        onOpenChange={(next) => {
          // The money is on its way, and this window is the only place that says how far it is.
          if (!next && busy !== "take") show(null);
        }}
      >
        <DialogContent showCloseButton={busy !== "take"} className={last.current === "keys" ? "sm:max-w-2xl" : undefined}>
          {last.current && <Body window={last.current} />}
        </DialogContent>
      </Dialog>
    </>
  );
}

function Body({ window }: { readonly window: WindowName }) {
  const { current } = useOwner().view.accounts;
  if (window === "keys") return <KeysHelp />;
  if (!current) return null;
  switch (window) {
    case "withdraw":
      return <Withdraw newest={current} />;
    case "limit":
      return <MoveLimit account={current} />;
    case "add":
      return <AddMoney account={current} />;
    case "stop":
      return <Stop account={current} />;
    default:
      return null;
  }
}
