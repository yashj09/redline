import { usd } from "@/stage/money";
import type { Account } from "../account";
import { useOwner } from "../context";
import { RouteLink } from "../parts";
import { loanRisk, loanTitle, yearly } from "./loan-words";

/** Home's one block about lending. It is a sentence until there is a loan. */
export function LoanLine({ account }: { readonly account: Account }) {
  const { view } = useOwner();
  const { lending, strategyKind } = account.row;
  const { loan } = lending;
  const feed = view.state?.feed ?? null;
  if (!lending.enabled) return null;

  if (!loan) {
    const rate = lending.idleSupplies[0]?.supplyAprPct ?? null;
    return (
      <p className="mx-gutter mt-8 border-t pt-5 text-pretty">
        {account.lent > 0
          ? `${usd(account.lent)} it isn\u2019t using is lent out on Blend, earning ${yearly(rate)}. `
          : "It can also hold a loan on Blend, and guard it. "}
        <RouteLink to="loan">{account.lent > 0 ? "See the details" : "See how"}</RouteLink>
      </p>
    );
  }
  return (
    <section className="mx-gutter mt-10 grid gap-x-(--gap) gap-y-3 border-t-8 border-foreground pt-6 md:grid-cols-[minmax(0,1fr)_var(--side)]">
      <div className="flex max-w-[34em] flex-col gap-2.5">
        <h2 className="font-[680]">{loanTitle(loan, feed)}</h2>
        <p className="text-pretty">{loanRisk(loan, strategyKind, feed)}</p>
      </div>
      <div className="flex flex-col items-start gap-2.5">
        <p>It costs {yearly(loan.borrowAprPct)} in {loan.poolName}.</p>
        <RouteLink to="loan">See the loan</RouteLink>
      </div>
    </section>
  );
}
