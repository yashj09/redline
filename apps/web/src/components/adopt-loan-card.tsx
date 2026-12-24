import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangleIcon,
  ArrowDownToLineIcon,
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
import { fetchAdoptPlan } from "@/lib/api";
import {
  formatUsdc,
  formatXlm,
  shortAddress,
  type AdoptPlanResponseView,
  type ContractId,
  type RunMode,
  type StrategyRow,
  type TxRecord,
} from "@/lib/wire";

interface AdoptLoanCardProps {
  readonly runMode: RunMode;
  readonly hasOwner: boolean;
  readonly ownerAddress: string | null;
  readonly selectedStrategy: StrategyRow | null;
  readonly busy: boolean;
  readonly adopting: boolean;
  readonly lastAdoptTx: TxRecord | null;
  readonly onAdoptLoan: (
    mandateId: ContractId,
    fromPool: ContractId,
    toPool: ContractId,
    debtLimitStroops: string,
  ) => Promise<void>;
}

export function AdoptLoanCard({
  runMode,
  hasOwner,
  ownerAddress,
  selectedStrategy,
  busy,
  adopting,
  lastAdoptTx,
  onAdoptLoan,
}: AdoptLoanCardProps) {
  const lending = selectedStrategy?.lending ?? null;
  const hasMandateLoan = Boolean(lending?.loan);
  const canQuery = Boolean(
    runMode === "live" &&
      hasOwner &&
      selectedStrategy &&
      lending?.enabled &&
      !hasMandateLoan,
  );

  const [plan, setPlan] = useState<AdoptPlanResponseView | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadPlan = useCallback(async () => {
    if (!canQuery || !selectedStrategy) {
      setPlan(null);
      setError(null);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const next = await fetchAdoptPlan(selectedStrategy.mandateId);
      setPlan(next);
    } catch (err) {
      setPlan(null);
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [
    canQuery,
    ownerAddress,
    selectedStrategy?.mandateId,
    selectedStrategy?.lifecycle,
    lending?.loan?.pool,
  ]);

  useEffect(() => {
    void loadPlan();
  }, [loadPlan]);

  const unavailableReason =
    runMode !== "live"
      ? "Adopting a wallet Blend loan runs on Stellar Testnet. Start with pnpm demo:live."
      : !hasOwner
        ? "Connect a Stellar wallet or click Use demo owner to inspect wallet Blend loans."
        : !selectedStrategy
          ? "Deploy and select a live Mandate to adopt a wallet loan into it."
          : !lending?.enabled
            ? "This Mandate does not allow Blend lending pools. Enable Blend Pools in Mandate Setup."
            : hasMandateLoan
              ? "This Mandate already holds an active Blend loan. A Mandate can hold at most one loan."
              : null;

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center justify-between gap-2">
          <div className="flex flex-col gap-1">
            <CardTitle>Adopt Wallet Loan</CardTitle>
            <CardDescription>
              Move an existing Blend loan from the Owner&apos;s wallet into this Mandate in one Owner-signed transaction.
            </CardDescription>
          </div>
          {canQuery && (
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
                <ArrowDownToLineIcon />
              </EmptyMedia>
              <EmptyTitle>Adopt Unavailable</EmptyTitle>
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
            <AlertTitle>Wallet Loan Check Failed</AlertTitle>
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : plan && plan.loans.length === 0 ? (
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <ArrowDownToLineIcon />
              </EmptyMedia>
              <EmptyTitle>No Wallet Blend Loans</EmptyTitle>
              <EmptyDescription>
                The connected Owner wallet has no active Blend loans on TestnetV2 or TestnetV2.1.
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : plan ? (
          <div className="flex flex-col gap-4">
            {plan.loans.map((entry, idx) => (
              <div key={entry.kind === "adoptable" ? entry.fromPool : `${entry.pool}-${idx}`} className="flex flex-col gap-3">
                {idx > 0 && <Separator />}
                {entry.kind === "unsupported" ? (
                  <Alert>
                    <InfoIcon />
                    <AlertTitle>Unsupported Loan on {entry.poolName}</AlertTitle>
                    <AlertDescription>{entry.reason}</AlertDescription>
                  </Alert>
                ) : (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-2">
                        <Badge variant="outline">{entry.fromPoolName}</Badge>
                        <span className="text-muted-foreground">&rarr;</span>
                        <Badge variant="secondary">{entry.toPoolName}</Badge>
                      </div>
                      <span className="font-mono text-muted-foreground">
                        {formatXlm(entry.collateralAmount, 2)} / {formatUsdc(entry.debtAmount, 2)}
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-4">
                      <div className="flex flex-col gap-1">
                        <span className="text-xs text-muted-foreground">Borrow APR</span>
                        <span className="font-mono text-sm font-semibold">
                          {entry.sourceBorrowAprPct.toFixed(2)}% &rarr; {entry.destBorrowAprPct.toFixed(2)}%
                        </span>
                        <span className="font-mono text-xs text-muted-foreground">
                          Delta: {entry.aprDeltaBps >= 0 ? "+" : ""}
                          {entry.aprDeltaBps} bps
                        </span>
                      </div>
                      <div className="flex flex-col gap-1">
                        <span className="text-xs text-muted-foreground">Health (Our Feed)</span>
                        <span className="font-mono text-sm font-semibold">
                          {entry.healthFeed.before.toFixed(3)} &rarr; {entry.healthFeed.after.toFixed(3)}
                        </span>
                        <span className="font-mono text-xs text-muted-foreground">
                          Blend oracle: {entry.healthBlend.before.toFixed(3)} &rarr;{" "}
                          {entry.healthBlend.after.toFixed(3)}
                        </span>
                      </div>
                    </div>

                    <span className="font-mono text-xs text-muted-foreground">
                      Max repay limit: {formatUsdc(entry.debtLimit, 4)} (unused buffer stays in the Mandate as idle USDC).
                    </span>

                    {entry.destinationCostsMore && (
                      <Alert variant="destructive">
                        <AlertTriangleIcon />
                        <AlertTitle>Destination Costs More</AlertTitle>
                        <AlertDescription>
                          {entry.toPoolName} borrow APR is {entry.aprDeltaBps} bps higher than{" "}
                          {entry.fromPoolName}. Adopting into {entry.toPoolName} increases borrow cost.
                        </AlertDescription>
                      </Alert>
                    )}

                    {selectedStrategy.strategyKind !== "hedge" && (
                      <Alert>
                        <InfoIcon />
                        <AlertTitle>This Strategy Will Not Hedge the Loan</AlertTitle>
                        <AlertDescription>
                          Only Loan Protection opens a hedge. Once adopted, collateral price moves count toward this Mandate&apos;s loss limits.
                        </AlertDescription>
                      </Alert>
                    )}

                    {entry.reason && (
                      <Alert>
                        <InfoIcon />
                        <AlertTitle>Cannot Adopt Yet</AlertTitle>
                        <AlertDescription>{entry.reason}</AlertDescription>
                      </Alert>
                    )}

                    <div className="flex justify-end">
                      <Button
                        type="button"
                        disabled={busy || !entry.canExecute}
                        onClick={() =>
                          void onAdoptLoan(
                            selectedStrategy.mandateId,
                            entry.fromPool,
                            entry.toPool,
                            entry.debtLimit.toString(),
                          )
                        }
                      >
                        {adopting ? (
                          <Spinner data-icon="inline-start" />
                        ) : (
                          <ArrowDownToLineIcon data-icon="inline-start" />
                        )}
                        Adopt {entry.fromPoolName} &rarr; {entry.toPoolName}
                      </Button>
                    </div>
                  </>
                )}
              </div>
            ))}
          </div>
        ) : null}

        {lastAdoptTx && (
          <>
            <Separator />
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <Badge variant={lastAdoptTx.status === "SUCCESS" ? "default" : "destructive"}>
                Last adopt: {lastAdoptTx.status}
              </Badge>
              <a
                href={lastAdoptTx.explorerUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 font-mono text-primary underline-offset-4 hover:underline"
              >
                <span>{shortAddress(lastAdoptTx.hash)}</span>
                <ExternalLinkIcon className="size-3" />
              </a>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
