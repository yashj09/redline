import { useOwner } from "@/app/context";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { Failure } from "@/terminal/failure";

/** Live only, and only while nobody is connected. */
export function Connect() {
  const { store, view: { busy } } = useOwner();
  return (
    <div className="flex flex-col gap-3">
      <p>
        <b className="font-bold">Whose money is it?</b>{" "}
        <span className="text-muted-foreground">That wallet sets the rules, and it is the only place the money can go back to.</span>
      </p>
      <Button variant="go" size="xl" disabled={busy !== null} onClick={() => void store.connectDemo()}>
        {busy === "connect-demo" && <Spinner data-icon="inline-start" />}
        Use a demo wallet
      </Button>
      <p className="text-muted-foreground">
        {busy === "connect-demo" ? "Making it and borrowing the USDC. About 20 seconds." : "It is made now, with about 50 test USDC in it."}
      </p>
      <Button variant="secondary" size="xl" disabled={busy !== null} onClick={() => void store.connectWallet()}>
        {busy === "connect-wallet" && <Spinner data-icon="inline-start" />}
        Connect your own wallet
      </Button>
      <p className="text-muted-foreground">It needs testnet USDC, and some XLM for fees. This is testnet, so none of it has a value.</p>
      <Failure tasks={["connect-demo", "connect-wallet"]} />
    </div>
  );
}
