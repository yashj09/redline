import { useRef } from "react";
import type { Account } from "@/app/account";
import { useOwner } from "@/app/context";
import { asPasserBy } from "@/app/taking";
import { Button } from "@/components/ui/button";
import { DialogClose, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";
import { usd } from "@/lib/money";
import { Failure } from "@/terminal/failure";
import { useTerminal } from "@/terminal/terminal-context";

/** Asks before a passer-by closes an account on testnet, because that costs its owner the fee. */
export function CloseAccount({ newest }: { readonly newest: Account }) {
  const { store, view: { busy } } = useOwner();
  const { close } = useTerminal();
  const closing = busy === "passer-by";
  // The account empties while it closes. The window keeps the words the owner said yes to.
  const held = useRef(newest);
  if (!closing && newest.status !== "closed") held.current = newest;
  const account = held.current;
  return (
    <>
      <DialogHeader>
        <DialogTitle>Close it as a passer-by?</DialogTitle>
        <DialogDescription>It stopped checking in, so the contract lets anyone close it. You can also start it again.</DialogDescription>
      </DialogHeader>
      <ul className="flex flex-col gap-2">
        {asPasserBy(account).map((line) => <li key={line} className="text-pretty">{line}</li>)}
      </ul>
      <Failure tasks={["passer-by"]} />
      <DialogFooter>
        <DialogClose disabled={closing} render={<Button variant="secondary" size="lg" />}>Not now</DialogClose>
        <Button
          variant="destructive"
          size="lg"
          disabled={busy !== null || !account.row.unwindable}
          onClick={async () => {
            if (await store.closeAsPasserBy()) close("close");
          }}
        >
          {closing && <Spinner data-icon="inline-start" />}
          Close it for a {usd(account.fee)} fee
        </Button>
      </DialogFooter>
    </>
  );
}
