import { useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Field, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  contractExplorerUrl,
  formatUsdc,
  formatXlm,
  parseTokenAmount,
  parseUsdcInputToTokenAmount,
  type ContractId,
  type LoanRow,
} from "@/lib/wire";
import { ActionButton } from "./action-button";
import { AmountField } from "./amount-field";
import { Block, Fact, Facts } from "./block";
import { percent, ratio, type LendingPartProps } from "./lending-parts";
import { ExplorerLink } from "./tx-link";

function loanState({ hedgeCoveragePct, healthFeed, triggerHealth }: LoanRow): string {
  if (hedgeCoveragePct >= 95) return "Protected";
  if (hedgeCoveragePct > 0) return "Partly protected";
  return healthFeed !== null && healthFeed < triggerHealth ? "Below the trigger" : "Healthy";
}

export function OpenLoan({ actions, account, owner, lending, loan, busy }: LendingPartProps & { readonly loan: LoanRow }) {
  const [topUp, setTopUp] = useState("0");
  const [error, setError] = useState<string>();
  const shortfall = loan.debt - lending.liquidUsdc - lending.totalIdleSupplied;
  const missing = shortfall > 0n ? formatUsdc(parseTokenAmount(shortfall)) : null;

  const close = () => {
    try {
      const amount = parseUsdcInputToTokenAmount(topUp || "0");
      if (amount < shortfall) {
        setError(`Add at least ${missing} to repay all of it.`);
        return;
      }
      setError(undefined);
      void actions.closeLoan(amount.toString());
    } catch {
      setError("Enter an amount like 20 or 0.5");
    }
  };

  return (
    <Block
      title="Your loan"
      text={
        <>
          Held by this account in <ExplorerLink href={contractExplorerUrl(loan.pool)}>{loan.poolName}</ExplorerLink>. Below the
          trigger, the Loan Protection strategy sells XLM short to cover it.
        </>
      }
    >
      <Facts>
        <Fact label="State">{loanState(loan)}</Fact>
        <Fact
          label="Collateral"
          note={loan.collateralDeltaUsdc !== null && `Moves like ${formatUsdc(loan.collateralDeltaUsdc)} of XLM`}
        >
          {formatXlm(loan.collateralAmount)}
        </Fact>
        <Fact label="Debt" note={`Costs ${percent(loan.borrowAprPct)} a year`}>
          {formatUsdc(loan.debt)}
        </Fact>
        <Fact label="Health, our price" note={`Trigger below ${loan.triggerHealth.toFixed(2)}, release at ${loan.releaseHealth.toFixed(2)}`}>
          {ratio(loan.healthFeed)}
        </Fact>
        <Fact label="Health, Blend’s price" note="Blend prices XLM separately.">
          {ratio(loan.healthBlend)}
        </Fact>
        <Fact label="Short against it" note={`${loan.hedgeCoveragePct.toFixed(0)}% of the collateral`}>
          {formatUsdc(loan.hedgeShortNotional)}
        </Fact>
      </Facts>
      {account.strategyKind !== "hedge" && (
        <Alert>
          <AlertTitle>Nothing protects this loan</AlertTitle>
          <AlertDescription>
            Only the Loan Protection strategy does. Moves in the collateral still count towards this account’s brakes.
          </AlertDescription>
        </Alert>
      )}
      <form
        className="flex flex-wrap items-start gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          close();
        }}
      >
        <div className="max-w-md">
          <AmountField
            id="loan-top-up"
            label="Add from your wallet"
            unit="USDC"
            value={topUp}
            error={error}
            disabled={busy}
            help={
              missing
                ? `The account is ${missing} short. Money behind the short is not available until the short closes.`
                : "Repaid from ready USDC first, then from what is lent out. The collateral goes straight back to you."
            }
            onChange={setTopUp}
          />
        </div>
        <ActionButton type="submit" variant="destructive" className="mt-7" disabled={!owner || busy} running={actions.busy === "close-loan"}>
          Repay and close
        </ActionButton>
      </form>
    </Block>
  );
}

export function NewLoan({ actions, account, owner, lending, busy }: LendingPartProps) {
  const pools = lending.allowedPools;
  const [chosen, setChosen] = useState<ContractId | null>(null);
  const [collateral, setCollateral] = useState("800");
  const [borrow, setBorrow] = useState("55");
  const [error, setError] = useState<string>();
  const pool = pools.find(({ id }) => id === chosen)?.id ?? pools[0]?.id;

  const open = () => {
    try {
      const [xlm, usdc] = [parseUsdcInputToTokenAmount(collateral), parseUsdcInputToTokenAmount(borrow)];
      if (!pool || xlm <= 0n || usdc <= 0n) throw new RangeError();
      setError(undefined);
      void actions.openLoan(pool, xlm.toString(), usdc.toString());
    } catch {
      setError("Enter amounts above 0, like 800 and 55.");
    }
  };

  return (
    <Block title="Borrow against XLM" text="The loan belongs to the account, so the Loan Protection strategy can guard it.">
      <form
        className="flex flex-col gap-5"
        onSubmit={(event) => {
          event.preventDefault();
          open();
        }}
      >
        <FieldGroup className="grid gap-5 sm:grid-cols-3">
          <Field data-disabled={busy}>
            <FieldLabel htmlFor="loan-pool">Pool</FieldLabel>
            <Select
              items={pools.map(({ id, name }) => ({ value: id, label: name }))}
              value={pool ?? null}
              disabled={busy}
              onValueChange={(next) => setChosen(next)}
            >
              <SelectTrigger id="loan-pool" className="w-full">
                <SelectValue placeholder="Choose a pool" />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {pools.map(({ id, name }) => (
                    <SelectItem key={id} value={id}>
                      {name}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          </Field>
          <AmountField id="loan-collateral" label="Collateral" unit="XLM" value={collateral} disabled={busy} onChange={setCollateral} />
          <AmountField id="loan-borrow" label="Borrow" unit="USDC" value={borrow} disabled={busy} onChange={setBorrow} />
        </FieldGroup>
        {error && <FieldError>{error}</FieldError>}
        <div>
          <ActionButton
            type="submit"
            disabled={!owner || busy || account.lifecycle !== "Active" || !pool}
            running={actions.busy === "open-loan"}
          >
            Open the loan
          </ActionButton>
        </div>
      </form>
    </Block>
  );
}
