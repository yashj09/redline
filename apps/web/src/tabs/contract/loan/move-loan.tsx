import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { fetchAdoptPlan, fetchRefinancePlan } from "@/lib/api";
import {
  tokenAmountToNumber,
  type AdoptableLoanPlanView,
  type AdoptPlanEntryView,
  type LendingView,
  type RefinancePlanView,
} from "@/lib/wire";
import { usd } from "@/lib/money";
import type { Account } from "@/app/account";
import { useOwner } from "@/app/context";
import { LoanPart } from "./loan-part";
import { xlm } from "@/app/loan-words";
import { usePlan } from "@/app/use-plan";

const rate = (percent: number): string => `${percent.toFixed(2)}%`;

export function Refinance({ account, lending }: { readonly account: Account; readonly lending: LendingView }) {
  const { store, view } = useOwner();
  const { mandateId, mode, lifecycle } = account.row;
  const key = lending.refinancerEnabled ? `${mandateId} ${mode} ${lifecycle} ${lending.loan?.pool}` : null;
  const { plan, loading, error, reload } = usePlan(key, () => fetchRefinancePlan(mandateId));
  const busy = view.busy !== null;

  if (!lending.refinancerEnabled) {
    return <LoanPart title="It stays in this pool." text={<p>You left moving loans out when you set the agent up.</p>} />;
  }
  return (
    <LoanPart
      title={plan && !plan.supportedRoute ? `It is already in ${plan.fromPoolName}.` : "Move it to a newer pool."}
      text={
        <>
          {plan?.supportedRoute && <MoveWords plan={plan} />}
          {plan && !plan.supportedRoute && <p>That is the newest pool, and there is no route back.</p>}
          <PlanTrouble loading={loading && !plan} error={error} />
        </>
      }
    >
      {plan?.supportedRoute && (
        <Button variant="secondary" disabled={busy || !plan.canExecute} onClick={() => void store.refinance(plan.toPool, plan.receiver)}>
          {view.busy === "refinance" && <Spinner data-icon="inline-start" />}
          Move the loan
        </Button>
      )}
      <CheckAgain busy={busy || loading} onClick={reload} />
    </LoanPart>
  );
}

export function AdoptLoan({ account }: { readonly account: Account }) {
  const { view } = useOwner();
  const { mandateId, lifecycle } = account.row;
  const owner = view.state?.owner?.address ?? null;
  const { plan, loading, error, reload } = usePlan(owner && `${owner} ${mandateId} ${lifecycle}`, () => fetchAdoptPlan(mandateId));
  const loans = plan?.loans ?? [];

  if (loans.length === 0) {
    return (
      <LoanPart
        title="Bring in a loan you already have."
        text={
          <>
            {plan && <p>Your wallet has no loan on Blend to bring in.</p>}
            <PlanTrouble loading={loading && !plan} error={error} />
          </>
        }
      >
        <CheckAgain busy={view.busy !== null || loading} onClick={reload} />
      </LoanPart>
    );
  }
  return loans.map((loan) => (
    <WalletLoan key={loan.kind === "adoptable" ? loan.fromPool : loan.pool} loan={loan} onReload={reload} loading={loading} />
  ));
}

function WalletLoan({ loan, loading, onReload }: { readonly loan: AdoptPlanEntryView; readonly loading: boolean; readonly onReload: () => void }) {
  const { store, view } = useOwner();
  const busy = view.busy !== null;
  if (loan.kind === "unsupported") {
    return <LoanPart title={`Your loan in ${loan.poolName} can\u2019t be brought in.`} text={<p>{loan.reason}</p>} />;
  }
  return (
    <LoanPart
      title="Bring in the loan from your wallet."
      text={
        <>
          <MoveWords plan={loan} />
          <p>It repays up to {usd(tokenAmountToNumber(loan.debtLimit))}. What is left of that stays with the agent.</p>
        </>
      }
    >
      <Button
        variant="secondary"
        disabled={busy || !loan.canExecute}
        onClick={() => void store.adoptLoan(loan.fromPool, loan.toPool, loan.debtLimit.toString())}
      >
        {view.busy === "adopt-loan" && <Spinner data-icon="inline-start" />}
        Bring it in
      </Button>
      <CheckAgain busy={busy || loading} onClick={onReload} />
    </LoanPart>
  );
}

/** Before and after, for any loan that changes pool. */
function MoveWords({ plan }: { readonly plan: RefinancePlanView | AdoptableLoanPlanView }) {
  const { sourceBorrowAprPct: from, destBorrowAprPct: to, destinationCostsMore, healthFeed } = plan;
  return (
    <>
      <p>
        Your {xlm(plan.collateralAmount)} and the {usd(tokenAmountToNumber(plan.debtAmount))} you owe go from {plan.fromPoolName}{" "}
        to {plan.toPoolName} together. It is one transaction. If any step fails, nothing changes.
      </p>
      <p>
        The yearly cost {destinationCostsMore ? "rises" : "drops"}{" "}
        <b className="font-bold">
          from {rate(from)} to {rate(to)}
        </b>
        . Its health goes from {healthFeed.before.toFixed(2)} to {healthFeed.after.toFixed(2)}. Rates can change later.
      </p>
      {plan.reason && (
        <Alert>
          <AlertTitle>Not possible right now</AlertTitle>
          <AlertDescription>{plan.reason}</AlertDescription>
        </Alert>
      )}
    </>
  );
}

function PlanTrouble({ loading, error }: { readonly loading: boolean; readonly error: string | null }) {
  if (loading) return <Skeleton className="h-14 w-full" />;
  return (
    error && (
      <Alert variant="destructive">
        <AlertTitle>Couldn’t read your loans.</AlertTitle>
        <AlertDescription>{error}</AlertDescription>
      </Alert>
    )
  );
}

function CheckAgain({ busy, onClick }: { readonly busy: boolean; readonly onClick: () => void }) {
  return (
    <Button variant="link" size="inline" disabled={busy} onClick={onClick}>
      Check again
    </Button>
  );
}
