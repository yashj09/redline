import { contractExplorerUrl, formatUsdc } from "@/lib/wire";
import { ActionButton } from "./action-button";
import { Block, Fact, Facts } from "./block";
import { percent, type LendingPartProps } from "./lending-parts";
import { ExplorerLink } from "./tx-link";

export function IdleMoney({ actions, account, owner, lending, busy }: LendingPartProps) {
  return (
    <Block
      title="Idle money"
      text="USDC the agent is not using earns interest in Blend, with 1 USDC kept back. The agent lends out again whatever you recall while it may trade."
    >
      <Facts>
        <Fact label="Ready to use">{formatUsdc(lending.liquidUsdc)}</Fact>
        <Fact label="Lent out">{formatUsdc(lending.totalIdleSupplied)}</Fact>
      </Facts>
      {lending.idleSupplies.length === 0 ? (
        <p className="text-muted-foreground">
          Nothing is lent out. It starts by itself once the account may trade, has no open trade, and holds more than 2 USDC.
        </p>
      ) : (
        <ul>
          {lending.idleSupplies.map(({ pool, poolName, amount, supplyAprPct }) => (
            <li key={pool} className="flex flex-wrap items-center justify-between gap-3 border-b py-3">
              <span>
                <ExplorerLink href={contractExplorerUrl(pool)}>{poolName}</ExplorerLink>
                <span className="block text-muted-foreground">
                  {formatUsdc(amount)} at {percent(supplyAprPct)}
                </span>
              </span>
              <ActionButton
                size="sm"
                variant="outline"
                disabled={!owner || busy || account.lifecycle === "Unwound"}
                running={actions.busy === `recall-${pool}`}
                aria-label={`Recall all USDC from ${poolName}`}
                onClick={() => void actions.recallIdle(pool)}
              >
                Recall it all
              </ActionButton>
            </li>
          ))}
        </ul>
      )}
    </Block>
  );
}
