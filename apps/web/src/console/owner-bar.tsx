import { formatUsdc, shortAddress, type ConsoleMeta, type ConsoleState } from "@/lib/wire";
import { ActionButton } from "./action-button";
import type { ConsoleActions } from "./use-actions";

interface OwnerBarProps {
  readonly owner: ConsoleState["owner"];
  readonly meta: ConsoleMeta | null;
  readonly actions: ConsoleActions;
}

/** Live mode only: whose testnet money this is. */
export function OwnerBar({ owner, meta, actions }: OwnerBarProps) {
  const busy = actions.busy !== null;
  const balance = meta?.ownerUsdcBalance ?? null;
  return (
    <section className="flex flex-wrap items-center justify-between gap-x-8 gap-y-4 border-t-2 border-foreground py-5">
      <p className="text-lede">
        {owner ? (
          <>
            <b className="font-bold">{owner.kind === "demo" ? "Demo owner" : "Your wallet"}</b> {shortAddress(owner.address)}
            {balance !== null && <span className="text-muted-foreground"> with {formatUsdc(balance)}</span>}
          </>
        ) : (
          <>
            <b className="font-bold">First, choose an owner.</b> The owner sets the rules and gets the money back.
          </>
        )}
      </p>
      <div className="flex flex-wrap gap-3">
        <ActionButton
          variant={owner ? "outline" : "default"}
          disabled={busy}
          running={actions.busy === "wallet"}
          onClick={() => void actions.connectWallet()}
        >
          {owner?.kind === "wallet" ? "Connect another wallet" : "Connect a wallet"}
        </ActionButton>
        <ActionButton variant="outline" disabled={busy} running={actions.busy === "demo-owner"} onClick={() => void actions.demoOwner()}>
          {owner?.kind === "demo" ? "New demo owner" : "Use a demo owner"}
        </ActionButton>
      </div>
    </section>
  );
}
