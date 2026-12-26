import { lazy, Suspense, useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Skeleton } from "@/components/ui/skeleton";
import { formatPrice18, formatSignedUsdc, formatUsdc, parseUsdcInputToTokenAmount, type StrategyRow } from "@/lib/wire";
import { ActionButton } from "./action-button";
import { AmountField } from "./amount-field";
import { Block, Fact, Facts } from "./block";
import { StrategyPicker } from "./strategy-picker";
import type { ConsoleActions } from "./use-actions";
import type { ConsoleData } from "./use-console";

const PriceCharts = lazy(() => import("./price-charts"));

interface AccountTabProps {
  readonly data: ConsoleData;
  readonly actions: ConsoleActions;
  readonly account: StrategyRow;
}

const HEALTH = { ok: "Fine", warning: "Close to its brake", critical: "Past its brake", flat: "Nothing at risk" } as const;

export function AccountTab({ data: { state, options, points }, actions, account }: AccountTabProps) {
  const { position, limits, usage } = account;
  const busy = actions.busy !== null;
  const active = account.lifecycle === "Active";
  const ownerCan = Boolean(state?.owner) && active && !busy;
  const strategy = options.find(({ id }) => id === account.strategyKind);
  const canChangeStrategy = active && !account.agentRunning && !position;

  return (
    <>
      {account.agentError && (
        <Alert variant="destructive" className="mb-7">
          <AlertTitle>The agent stopped with an error</AlertTitle>
          <AlertDescription>{account.agentError}</AlertDescription>
        </Alert>
      )}

      <Block title="Who may trade" text="Only you can let the agent trade. It can lock itself, but it can’t unlock itself.">
        <div className="flex flex-wrap gap-3">
          {account.mode === "Normal" ? (
            <ActionButton variant="destructive" disabled={!ownerCan} running={actions.busy === "lock"} onClick={() => void actions.lock()}>
              Lock it
            </ActionButton>
          ) : (
            <>
              <ActionButton disabled={!ownerCan} running={actions.busy === "arm"} onClick={() => void actions.arm()}>
                Let it trade
              </ActionButton>
              {account.mode !== "Stopped" && (
                <ActionButton variant="destructive" disabled={!ownerCan} running={actions.busy === "lock"} onClick={() => void actions.lock()}>
                  Lock it
                </ActionButton>
              )}
            </>
          )}
          <ActionButton
            variant="outline"
            disabled={!active || busy}
            running={actions.busy === "agent"}
            onClick={() => void (account.agentRunning ? actions.stopAgent() : actions.startAgent())}
          >
            {account.agentRunning ? "Stop the agent" : "Start the agent"}
          </ActionButton>
        </div>
        {!active && <p className="text-muted-foreground">This account is closed. Create a new one under Rules.</p>}
      </Block>

      <Block title="What it holds">
        <Facts>
          <Fact
            label="Trade"
            note={position && `Opened at ${formatPrice18(position.entryPrice, 4)}`}
          >
            {position ? `${formatUsdc(position.notional)} ${position.side}` : "None"}
          </Fact>
          <Fact label="On that trade">{position ? formatSignedUsdc(position.unrealizedPnl) : "\u2013"}</Fact>
          <Fact label="Risk">{HEALTH[account.health]}</Fact>
          <Fact label="In the market" note={`of ${formatUsdc(limits.maxPositionNotional)}`}>
            {formatUsdc(usage.inMarket)}
          </Fact>
          <Fact label="Lost today" note={`Brakes at ${formatUsdc(limits.maxDailyLoss)}`}>
            {formatUsdc(usage.dailyLoss)}
          </Fact>
          <Fact label="Leverage" note={`up to ${limits.maxLeverageBps / 10_000}x`}>
            {(usage.leverageBps / 10_000).toFixed(1)}x
          </Fact>
        </Facts>
      </Block>

      <Block title="Value and price">
        {points.length < 2 ? (
          <Skeleton className="h-90 w-full" />
        ) : (
          <Suspense fallback={<Skeleton className="h-90 w-full" />}>
            <PriceCharts points={points} />
          </Suspense>
        )}
      </Block>

      <Block title="Strategy" text={canChangeStrategy ? "Changes take effect when you start the agent." : undefined}>
        {canChangeStrategy ? (
          <Field>
            <FieldLabel htmlFor="account-strategy">Strategy</FieldLabel>
            <StrategyPicker
              id="account-strategy"
              options={options}
              value={account.strategyKind}
              disabled={busy}
              onChange={(kind) => void actions.changeStrategy(kind)}
            />
            <FieldDescription>{strategy?.description}</FieldDescription>
          </Field>
        ) : (
          <p>
            <b className="font-bold">{strategy?.name ?? account.strategy}.</b> {strategy?.description}{" "}
            {active && "Stop the agent and close its trade to change it."}
          </p>
        )}
      </Block>

      {active && <Deposit actions={actions} disabled={!ownerCan} />}
    </>
  );
}

function Deposit({ actions, disabled }: { readonly actions: ConsoleActions; readonly disabled: boolean }) {
  const [amount, setAmount] = useState("20");
  const [error, setError] = useState<string>();

  const submit = () => {
    try {
      const parsed = parseUsdcInputToTokenAmount(amount);
      if (parsed <= 0n) throw new RangeError();
      setError(undefined);
      void actions.deposit(parsed.toString());
    } catch {
      setError("Enter an amount like 20 or 0.5");
    }
  };

  return (
    <Block title="Add money" text="It moves from your wallet into the contract.">
      <form
        className="flex flex-wrap items-start gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <div className="w-48">
          <AmountField id="deposit" label="Amount" unit="USDC" value={amount} error={error} disabled={disabled} onChange={setAmount} />
        </div>
        <ActionButton type="submit" variant="outline" className="mt-7" disabled={disabled} running={actions.busy === "deposit"}>
          Deposit
        </ActionButton>
      </form>
    </Block>
  );
}
