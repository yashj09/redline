import { useState } from "react";
import type { Account } from "@/app/account";
import { useOwner } from "@/app/context";
import { depositWords } from "@/app/rule-fields";
import { depositProblem, NEW_DRAFT, readAmount, rulesOf } from "@/app/rules";
import { Button } from "@/components/ui/button";
import { DialogClose, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FieldGroup } from "@/components/ui/field";
import { Spinner } from "@/components/ui/spinner";
import { usd } from "@/lib/money";
import { Failure } from "@/terminal/failure";
import { useTerminal } from "@/terminal/terminal-context";
import { AmountField } from "./amount-field";

export function AddMoney({ account }: { readonly account: Account }) {
  const { store, view, live, wallet } = useOwner();
  const { close } = useTerminal();
  const { worth } = account;
  const [typed, setTyped] = useState(() => Math.min(NEW_DRAFT.deposit, wallet ?? NEW_DRAFT.deposit).toFixed(2));
  const amount = readAmount(typed);
  const problem = depositProblem(amount, wallet);
  const adding = view.busy === "add";
  const ready = !problem && amount !== null && amount > 0;

  return (
    <form
      className="contents"
      onSubmit={async (event) => {
        event.preventDefault();
        if (ready && !view.busy && (await store.add(amount))) close("add");
      }}
    >
      <DialogHeader>
        <DialogTitle>Add money</DialogTitle>
        <DialogDescription>
          From your {live ? "" : "practice "}wallet{wallet !== null && `, which has ${usd(wallet)}`}. Only you can take it back out.
        </DialogDescription>
      </DialogHeader>
      <FieldGroup>
        <AmountField
          id="add-amount"
          label="Amount"
          value={typed}
          problem={problem}
          disabled={adding}
          help={wallet === 0 ? "Your wallet is empty. Take money out of another agent first." : `It has ${usd(worth)} now. ${depositWords(worth + (amount ?? 0), rulesOf(account))}`}
          onChange={setTyped}
        />
      </FieldGroup>
      <Failure tasks={["add"]} />
      <DialogFooter>
        <DialogClose disabled={adding} render={<Button variant="secondary" size="lg" />}>Cancel</DialogClose>
        <Button type="submit" size="lg" disabled={!ready || view.busy !== null}>
          {adding && <Spinner data-icon="inline-start" />}
          {ready ? `Put in ${usd(amount)}` : "Pick an amount"}
        </Button>
      </DialogFooter>
    </form>
  );
}
