import { Button } from "@/components/ui/button";
import { Sheet, SheetClose, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { usd } from "@/stage/money";
import type { Account } from "./account";
import { useOwner } from "./context";
import { GoButton } from "./parts";

interface StopSheetProps {
  readonly account: Account;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}

export function StopSheet({ account, open, onOpenChange }: StopSheetProps) {
  const { store } = useOwner();
  const { inMarket } = account;
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent>
        <SheetHeader>
          <SheetTitle>Stop it?</SheetTitle>
          <SheetDescription>
            It locks. It can’t buy or sell until you start it again. Your money stays in the account.
          </SheetDescription>
          {inMarket > 0 && (
            <p>
              <b className="font-[680]">The open {usd(inMarket)} trade stays open,</b> and can still gain or lose. To sell it
              too, take the money out instead.
            </p>
          )}
        </SheetHeader>
        <SheetFooter>
          <GoButton
            onClick={() => {
              onOpenChange(false);
              void store.stop();
            }}
          >
            Stop it
          </GoButton>
          <SheetClose render={<Button variant="link" size="inline" className="my-0" />}>Keep it trading</SheetClose>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
