import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import type { ContractId, LendingView } from "@/lib/wire";
import type { Account } from "@/app/account";
import { useOwner } from "@/app/context";
import { AmountField } from "@/windows/amount-field";
import { readAmount, toTokens } from "@/app/rules";
import { LoanPart } from "./loan-part";

export function NewLoan({ account, lending }: { readonly account: Account; readonly lending: LendingView }) {
  const { store, view } = useOwner();
  const pools = lending.allowedPools;
  const [chosen, setChosen] = useState<ContractId | null>(null);
  const [collateral, setCollateral] = useState("800");
  const [borrow, setBorrow] = useState("55");
  const pool = chosen ?? pools[0]?.id ?? null;
  const [xlm, usdc] = [readAmount(collateral), readAmount(borrow)];
  const ready = pool !== null && Boolean(xlm) && Boolean(usdc) && account.row.lifecycle === "Active";
  const problem = (amount: number | null) => (amount ? null : "Type an amount above 0.");

  return (
    <LoanPart
      title="Borrow against your XLM."
      text={<p>The XLM moves from your wallet into the agent’s account and backs the loan. The USDC goes to the agent to trade with.</p>}
    >
      <form
        className="flex w-full flex-col items-start gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (ready) void store.openLoan(pool, toTokens(xlm!).toString(), toTokens(usdc!).toString());
        }}
      >
        <FieldGroup>
          <AmountField id="collateral" label="XLM behind it" before="" after="XLM" value={collateral} problem={problem(xlm)} onChange={setCollateral} />
          <AmountField id="borrow" label="Borrow" value={borrow} problem={problem(usdc)} onChange={setBorrow} />
          <Field>
            <FieldLabel htmlFor="pool">Pool</FieldLabel>
            <Select
              items={pools.map(({ id, name }) => ({ value: id, label: name }))}
              value={pool}
              onValueChange={(next) => setChosen(next)}
            >
              <SelectTrigger id="pool" className="w-full">
                <SelectValue />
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
        </FieldGroup>
        <Button type="submit" variant="secondary" disabled={!ready || view.busy !== null}>
          {view.busy === "open-loan" && <Spinner data-icon="inline-start" />}
          Open the loan
        </Button>
      </form>
    </LoanPart>
  );
}
