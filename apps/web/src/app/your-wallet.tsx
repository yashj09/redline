import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { shortAddress } from "@/lib/wire";
import { usd } from "@/stage/money";
import { useOwner } from "./context";

/** Live only: whose testnet money this is. */
export function YourWallet() {
  const { store, view, wallet } = useOwner();
  const owner = view.state?.owner;
  const { busy, accounts } = view;
  // A new demo wallet replaces the only one that can take the money out of these.
  const needed = owner?.kind === "demo" && accounts.open.length + accounts.owing.length > 0;
  return (
    <section className="flex flex-col gap-1">
      <h3 className="font-[680]">
        {owner ? `${owner.kind === "demo" ? "Demo wallet" : "Your wallet"} ${shortAddress(owner.address)}` : "No wallet connected"}
      </h3>
      {wallet !== null && <p>It has {usd(wallet)}.</p>}
      <p className="flex flex-wrap gap-x-6 text-note">
        <Button variant="link" size="inline" disabled={busy !== null} onClick={() => void store.connectWallet()}>
          {busy === "connect-wallet" && <Spinner data-icon="inline-start" />}
          {owner?.kind === "wallet" ? "Connect another wallet" : "Connect your own wallet"}
        </Button>
        {!needed && (
          <Button variant="link" size="inline" disabled={busy !== null} onClick={() => void store.connectDemo()}>
            {busy === "connect-demo" && <Spinner data-icon="inline-start" />}
            {owner?.kind === "demo" ? "Make a new demo wallet" : "Use a demo wallet"}
          </Button>
        )}
      </p>
    </section>
  );
}
