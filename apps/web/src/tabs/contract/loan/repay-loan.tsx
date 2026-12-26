import { useState } from "react";
import { Button } from "@/components/ui/button";
import { FieldGroup } from "@/components/ui/field";
import { Spinner } from "@/components/ui/spinner";
import type { LendingView, LoanRow } from "@/lib/wire";
import { usd } from "@/lib/money";
import { useOwner } from "@/app/context";
import { AmountField } from "@/windows/amount-field";
import { readAmount, toTokens } from "@/app/rules";

export function RepayLoan({ loan, lending, closed }: { readonly loan: LoanRow; readonly lending: LendingView; readonly closed: boolean }) {
  const { store, view } = useOwner();
  const missing = Math.max(0, Math.ceil(Number(loan.debt - lending.liquidUsdc - lending.totalIdleSupplied) / 1e5) / 100);
  const [typed, setTyped] = useState<string | null>(null);
  const text = typed ?? (missing > 0 ? missing.toFixed(2) : "0");
  const topUp = readAmount(text);
  const problem =
    topUp === null ? "Type an amount, like 20 or 0." : topUp < missing ? `Add at least ${usd(missing)}, so all of it is repaid.` : null;

  return (
    <form
      className="flex w-full flex-col items-start gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (topUp !== null && !problem) void store.closeLoan(toTokens(topUp).toString());
      }}
    >
      <FieldGroup>
        <AmountField
          id="top-up"
          label="Add from your wallet"
          value={text}
          problem={problem}
          help={`${closed ? "" : "The agent\u2019s own cash pays first. "}The XLM comes straight back to you.`}
          onChange={setTyped}
        />
      </FieldGroup>
      <Button type="submit" variant="secondary" disabled={problem !== null || view.busy !== null}>
        {view.busy === "close-loan" && <Spinner data-icon="inline-start" />}
        Repay it and close it
      </Button>
    </form>
  );
}
