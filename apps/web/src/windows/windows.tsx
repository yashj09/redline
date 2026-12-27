import { useRef } from "react";
import { useOwner } from "@/app/context";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { holds, taskIn } from "@/terminal/failure-place";
import { useTerminal, type WindowName } from "@/terminal/terminal-context";
import { AddMoney } from "./add-money";
import { CloseAccount } from "./close-account";
import { Commands } from "./commands";
import { KeysHelp } from "./keys-help";
import { Details } from "./details";
import { Manage } from "./manage";
import { MoveLimit } from "./move-limit";
import { Stop } from "./stop";
import { Withdraw } from "./withdraw";

/** Nothing in these can be lost by a click beside them. */
const READING: ReadonlySet<WindowName> = new Set<WindowName>(["keys", "manage", "details"]);
const WIDTHS: Partial<Readonly<Record<WindowName, string>>> = { keys: "sm:max-w-2xl", details: "sm:max-w-4xl" };

/** Every window that opens over the terminal, one at a time. */
export default function Windows() {
  const { open, show } = useTerminal();
  const { store, view: { busy, failure } } = useOwner();
  // While it closes, a window keeps the words it had.
  const last = useRef<WindowName | null>(null);
  if (open && open !== "commands") last.current = open;
  return (
    <>
      <Commands open={open === "commands"} onOpenChange={(next) => show(next ? "commands" : null)} />
      <Dialog
        open={open !== null && open !== "commands"}
        // A window about money closes when someone says so, not when a click lands beside it.
        disablePointerDismissal={!last.current || !READING.has(last.current)}
        onOpenChange={(next) => {
          if (next || !open || holds(open, busy)) return;
          show(null);
          if (failure?.task === taskIn(open)) store.dropFailure();
        }}
      >
        <DialogContent showCloseButton={!last.current || !holds(last.current, busy)} className={last.current ? WIDTHS[last.current] : undefined}>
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
    case "close":
      return <CloseAccount newest={current} />;
    case "manage":
      return <Manage account={current} />;
    case "details":
      return <Details account={current} />;
    case "stop":
      return <Stop account={current} />;
    default:
      return null;
  }
}
