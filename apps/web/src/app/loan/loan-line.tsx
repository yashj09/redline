import { usd } from "@/stage/money";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import type { Account } from "../account";
import { useOwner } from "../context";
import { RouteLink } from "../parts";
import { go } from "../route";
import { loanRisk, loanTitle, yearly } from "./loan-words";

/** Home's one block about lending. It is a sentence until there is a loan. */
export function LoanLine({ account }: { readonly account: Account }) {
  const { view } = useOwner();
  const { lending } = account.row;
  const { loan } = lending;
  const feed = view.state?.feed ?? null;
  if (!lending.enabled) return null;

  if (!loan) {
    const rate = lending.idleSupplies[0]?.supplyAprPct ?? null;
    return (
      <div className="mx-gutter mt-8 flex flex-col gap-5">
        <Separator />
        <p className="text-pretty">
          {account.lent > 0
            ? `${usd(account.lent)} it isn\u2019t using is lent out on Blend, earning ${yearly(rate)}. `
            : "It can also hold a loan on Blend, and guard it. "}
          <RouteLink to="loan">{account.lent > 0 ? "See the details" : "See how"}</RouteLink>
        </p>
      </div>
    );
  }
  return (
    <section className="mx-gutter mt-10 grid gap-x-(--gap) gap-y-3 md:grid-cols-[minmax(0,1fr)_var(--side)]">
      <Separator variant="heavy" className="col-span-full mb-3" />
      <div className="flex max-w-[34em] flex-col gap-2.5">
        <h2 className="font-[680]">{loanTitle(loan, feed)}</h2>
        <p className="text-pretty">{loanRisk(loan, account, feed)}</p>
      </div>
      <div className="flex flex-col items-start gap-2.5">
        <p>It costs {yearly(loan.borrowAprPct)} in {loan.poolName}.</p>
        <RouteLink to="loan">See the loan</RouteLink>
      </div>
    </section>
  );
}

/** A closed agent is not on Home, but its loan still needs the owner. */
export function OwedLine({ account }: { readonly account: Account }) {
  const { store, view } = useOwner();
  return (
    <p className="text-pretty">
      <b className="font-[680]">An agent you closed still has a loan open.</b>{" "}
      {loanTitle(account.row.lending.loan!, view.state?.feed ?? null)}{" "}
      <Button
        variant="link"
        size="inline"
        onClick={() => {
          store.choose(account.id);
          go("loan");
        }}
      >
        Repay it
      </Button>
    </p>
  );
}
