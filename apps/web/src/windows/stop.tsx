import type { Account } from "@/app/account";
import { useOwner } from "@/app/context";
import { Button } from "@/components/ui/button";
import { DialogClose, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { usd } from "@/lib/money";
import { useTerminal } from "@/terminal/terminal-context";

export function Stop({ account: { inMarket } }: { readonly account: Account }) {
  const { store, view } = useOwner();
  const { show } = useTerminal();
  return (
    <>
      <DialogHeader>
        <DialogTitle>Stop it?</DialogTitle>
        <DialogDescription>It locks. It can’t buy or sell until you start it again. Your money stays in the account.</DialogDescription>
      </DialogHeader>
      {inMarket > 0 && (
        <p className="text-pretty">
          <b className="font-bold">The open {usd(inMarket)} trade stays open,</b> and can still gain or lose. To sell it too, withdraw
          everything instead.
        </p>
      )}
      <DialogFooter>
        <DialogClose render={<Button variant="secondary" size="lg" />}>Keep it trading</DialogClose>
        <Button
          variant="destructive"
          size="lg"
          disabled={view.busy !== null}
          onClick={() => {
            show(null);
            void store.stop();
          }}
        >
          Stop it
        </Button>
      </DialogFooter>
    </>
  );
}
