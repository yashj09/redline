import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangleIcon,
  ArrowRightLeftIcon,
  ExternalLinkIcon,
  InfoIcon,
  RefreshCwIcon,
} from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { fetchRefinancePlan } from "@/lib/api";
import {
  formatUsdc,
  formatXlm,
  shortAddress,
  type ContractId,
  type RefinancePlanView,
  type RunMode,
  type StrategyRow,
  type TxRecord,
} from "@/lib/wire";

interface RefinanceCardProps {
  readonly runMode: RunMode;
  readonly selectedStrategy: StrategyRow | null;
  readonly busy: boolean;
  readonly refinancing: boolean;
  readonly lastRefinanceTx: TxRecord | null;
  readonly onRefinance: (
    mandateId: ContractId,
    toPool: ContractId,
    receiver: ContractId,
  ) => Promise<void>;
}

export function RefinanceCard({
  runMode,
  selectedStrategy,
  busy,
  refinancing,
  lastRefinanceTx,
  onRefinance,
}: RefinanceCardProps) {
  const lending = selectedStrategy?.lending ?? null;
  const hasLoan = Boolean(lending?.loan);
  const canPlan = Boolean(
    runMode === "live" && selectedStrategy && lending?.refinancerEnabled && hasLoan,
  );

  const [plan, setPlan] = useState<RefinancePlanView | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadPlan = useCallback(async () => {
    if (!canPlan || !selectedStrategy) {
      setPlan(null);
      setError(null);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const next = await fetchRefinancePlan(selectedStrategy.mandateId);
      setPlan(next);
    } catch (err) {
      setPlan(null);
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [
    canPlan,
    selectedStrategy?.mandateId,
    selectedStrategy?.mode,
    selectedStrategy?.lifecycle,
    lending?.loan?.pool,
  ]);

  useEffect(() => {
    void loadPlan();
  }, [loadPlan]);

  const unavailableReason =
    runMode !== "live"
      ? "Single-tx flash-loan refinancing runs on Stellar Testnet. Start with pnpm demo:live."
      : !selectedStrategy
        ? "Select a live Mandate to plan or execute a Blend refinance."
        : !lending?.refinancerEnabled
          ? "This Mandate does not allow Blend pools and the Portage refinancer. Enable both toggles in Mandate Setup."
          : !hasLoan
            ? "Open a Blend loan on TestnetV2 first to preview or run a V2 -> V2.1 refinance."
            : null;

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center justify-between gap-2">
          <div className="flex flex-col gap-1">
            <CardTitle>Refinance</CardTitle>
            <CardDescription>
              Atomic flash-loan migration via Portage receiver. Route is TestnetV2 &rarr; TestnetV2.1 only.
            </CardDescription>
          </div>
          {canPlan && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={loading || busy}
              onClick={() => void loadPlan()}
            >
              {loading ? (
                <Spinner data-icon="inline-start" />
              ) : (
                <RefreshCwIcon data-icon="inline-start" />
              )}
              Refresh
            </Button>
          )}
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {unavailableReason || !selectedStrategy ? (
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <ArrowRightLeftIcon />
              </EmptyMedia>
              <EmptyTitle>Refinance Unavailable</EmptyTitle>
              <EmptyDescription>{unavailableReason}</EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : loading && !plan ? (
          <div className="flex flex-col gap-3">
            <Skeleton className="h-12 w-full rounded-lg" />
            <Skeleton className="h-20 w-full rounded-lg" />
          </div>
        ) : error ? (
          <Alert variant="destructive">
            <AlertTriangleIcon />
            <AlertTitle>Plan Read Failed</AlertTitle>
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : plan && !plan.supportedRoute ? (
          <Alert>
            <InfoIcon />
            <AlertTitle>Loan Is On {plan.fromPoolName}</AlertTitle>
            <AlertDescription>
              Borrow APR is {plan.sourceBorrowAprPct.toFixed(2)}%. The Portage receiver only moves loans from TestnetV2 to TestnetV2.1, so there is no route back.
            </AlertDescription>
          </Alert>
        ) : plan ? (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2">
                <Badge variant="outline">{plan.fromPoolName}</Badge>
                <span className="text-muted-foreground">&rarr;</span>
                <Badge variant="secondary">{plan.toPoolName}</Badge>
              </div>
              <span className="font-mono text-muted-foreground">
                {formatXlm(plan.collateralAmount, 2)} / {formatUsdc(plan.debtAmount, 2)}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="flex flex-col gap-1">
                <span className="text-xs text-muted-foreground">Borrow APR</span>
                <span className="font-mono text-sm font-semibold">
                  {plan.sourceBorrowAprPct.toFixed(2)}% &rarr; {plan.destBorrowAprPct.toFixed(2)}%
                </span>
                <span className="font-mono text-xs text-muted-foreground">
                  Delta: {plan.aprDeltaBps >= 0 ? "+" : ""}
                  {plan.aprDeltaBps} bps
                </span>
              </div>
              <div className="flex flex-col gap-1">
                <span className="text-xs text-muted-foreground">Health (Our Feed)</span>
                <span className="font-mono text-sm font-semibold">
                  {plan.healthFeed.before.toFixed(3)} &rarr; {plan.healthFeed.after.toFixed(3)}
                </span>
                <span className="font-mono text-xs text-muted-foreground">
                  Blend oracle: {plan.healthBlend.before.toFixed(3)} &rarr;{" "}
                  {plan.healthBlend.after.toFixed(3)}
                </span>
              </div>
            </div>

            {plan.destinationCostsMore && (
              <Alert variant="destructive">
                <AlertTriangleIcon />
                <AlertTitle>Destination Costs More</AlertTitle>
                <AlertDescription>
                  {plan.toPoolName} borrow APR is {plan.aprDeltaBps} bps higher than{" "}
                  {plan.fromPoolName}. Migrating increases borrow cost.
                </AlertDescription>
              </Alert>
            )}

            {plan.reason && (
              <Alert>
                <InfoIcon />
                <AlertTitle>Cannot Execute Yet</AlertTitle>
                <AlertDescription>{plan.reason}</AlertDescription>
              </Alert>
            )}
          </>
        ) : null}

        {lastRefinanceTx && (
          <>
            <Separator />
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <Badge variant={lastRefinanceTx.status === "SUCCESS" ? "default" : "destructive"}>
                Last refinance: {lastRefinanceTx.status}
              </Badge>
              <a
                href={lastRefinanceTx.explorerUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 font-mono text-primary underline-offset-4 hover:underline"
              >
                <span>{shortAddress(lastRefinanceTx.hash)}</span>
                <ExternalLinkIcon className="size-3" />
              </a>
            </div>
          </>
        )}
      </CardContent>
      {plan?.supportedRoute && selectedStrategy && (
        <CardFooter className="flex justify-end">
          <Button
            type="button"
            disabled={busy || !plan.canExecute}
            onClick={() =>
              void onRefinance(selectedStrategy.mandateId, plan.toPool, plan.receiver)
            }
          >
            {refinancing ? (
              <Spinner data-icon="inline-start" />
            ) : (
              <ArrowRightLeftIcon data-icon="inline-start" />
            )}
            Refinance {plan.fromPoolName} &rarr; {plan.toPoolName}
          </Button>
        </CardFooter>
      )}
    </Card>
  );
}
