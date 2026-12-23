import { useState } from "react";
import { ExternalLinkIcon, ShieldIcon, ShieldOffIcon, ShieldPlusIcon } from "lucide-react";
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
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  InputGroupText,
} from "@/components/ui/input-group";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Spinner } from "@/components/ui/spinner";
import {
  contractExplorerUrl,
  formatUsdc,
  formatXlm,
  parseTokenAmount,
  parseUsdcInputToTokenAmount,
  type ContractId,
  type RunMode,
  type StrategyRow,
} from "@/lib/wire";

interface LoanProtectionCardProps {
  readonly runMode: RunMode;
  readonly selectedStrategy: StrategyRow | null;
  readonly hasOwner: boolean;
  readonly busy: boolean;
  readonly pendingAction: "open-loan" | "close-loan" | null;
  readonly onOpenLoan: (
    mandateId: ContractId,
    pool: ContractId,
    collateralStroops: string,
    borrowStroops: string,
  ) => Promise<void>;
  readonly onCloseLoan: (mandateId: ContractId, topUpStroops: string) => Promise<void>;
}

export function LoanProtectionCard({
  runMode,
  selectedStrategy,
  hasOwner,
  busy,
  pendingAction,
  onOpenLoan,
  onCloseLoan,
}: LoanProtectionCardProps) {
  const lending = selectedStrategy?.lending ?? null;
  const pools = lending?.allowedPools ?? [];

  const [poolId, setPoolId] = useState<string>("");
  const [collateralXlm, setCollateralXlm] = useState("800");
  const [borrowUsdc, setBorrowUsdc] = useState("55");
  const [topUpUsdc, setTopUpUsdc] = useState("0");
  const [formError, setFormError] = useState<string | null>(null);

  const selectedPool = (poolId && pools.some((p) => p.id === poolId)
    ? poolId
    : pools[0]?.id ?? "") as ContractId;

  const unavailableReason =
    runMode !== "live"
      ? "Blend loans and automated hedge protection run on Stellar Testnet. Start with pnpm demo:live."
      : !selectedStrategy
        ? "Deploy and select a live Mandate to open or monitor a Blend loan."
        : !lending?.enabled
          ? "This Mandate does not allow Blend lending pools. Enable Blend Pools in Mandate Setup."
          : null;

  const handleOpenLoan = async () => {
    if (!selectedStrategy || !selectedPool) return;
    setFormError(null);
    try {
      const collat = parseUsdcInputToTokenAmount(collateralXlm);
      const borrow = parseUsdcInputToTokenAmount(borrowUsdc);
      if (collat <= 0n || borrow <= 0n) {
        setFormError("Collateral and borrow amounts must be greater than 0.");
        return;
      }
      await onOpenLoan(
        selectedStrategy.mandateId,
        selectedPool,
        collat.toString(),
        borrow.toString(),
      );
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Enter valid numeric amounts.");
    }
  };

  const handleCloseLoan = async () => {
    if (!selectedStrategy) return;
    setFormError(null);
    try {
      const topUp = parseUsdcInputToTokenAmount(topUpUsdc || "0");
      if (topUp < shortfall) {
        setFormError(`Add at least ${formatUsdc(parseTokenAmount(shortfall), 2)} to repay the full debt.`);
        return;
      }
      await onCloseLoan(selectedStrategy.mandateId, topUp.toString());
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Enter a valid USDC top-up amount.");
    }
  };

  const loan = lending?.loan ?? null;
  const shortfall =
    loan && lending ? loan.debt - lending.liquidUsdc - lending.totalIdleSupplied : 0n;
  const unprotected =
    loan !== null && selectedStrategy !== null && selectedStrategy.strategyKind !== "hedge";
  const feedHealthBelowTrigger =
    loan !== null && loan.healthFeed !== null && loan.healthFeed < loan.triggerHealth;

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center justify-between gap-2">
          <div className="flex flex-col gap-1">
            <CardTitle>Loan Protection</CardTitle>
            <CardDescription>
              Mandate-owned Blend loan monitored on our price feed for automated short hedging.
            </CardDescription>
          </div>
          {loan && (
            <Badge variant={feedHealthBelowTrigger ? "destructive" : "default"}>
              {loan.hedgeCoveragePct >= 95
                ? "Hedged"
                : loan.hedgeCoveragePct > 0
                  ? "Partially Hedged"
                  : feedHealthBelowTrigger
                    ? "Below Trigger"
                    : "Active Loan"}
            </Badge>
          )}
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {unavailableReason || !selectedStrategy || !lending ? (
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <ShieldIcon />
              </EmptyMedia>
              <EmptyTitle>Loan Protection Unavailable</EmptyTitle>
              <EmptyDescription>{unavailableReason}</EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : loan ? (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <a
                href={contractExplorerUrl(loan.pool)}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 font-medium text-primary underline-offset-4 hover:underline"
              >
                <span>Pool: {loan.poolName}</span>
                <ExternalLinkIcon className="size-3" />
              </a>
              <Badge variant="outline">
                Borrow APR:{" "}
                {loan.borrowAprPct !== null ? `${loan.borrowAprPct.toFixed(2)}%` : "n/a"}
              </Badge>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="flex flex-col gap-1">
                <span className="text-xs text-muted-foreground">Collateral</span>
                <span className="font-mono text-sm font-semibold">
                  {formatXlm(loan.collateralAmount, 2)}
                </span>
                <span className="font-mono text-xs text-muted-foreground">
                  Delta:{" "}
                  {loan.collateralDeltaUsdc !== null
                    ? formatUsdc(loan.collateralDeltaUsdc, 2)
                    : "n/a"}
                </span>
              </div>
              <div className="flex flex-col gap-1">
                <span className="text-xs text-muted-foreground">Debt</span>
                <span className="font-mono text-sm font-semibold">
                  {formatUsdc(loan.debt, 2)}
                </span>
                <span className="font-mono text-xs text-muted-foreground">
                  Short Hedge: {formatUsdc(loan.hedgeShortNotional, 2)} (
                  {loan.hedgeCoveragePct.toFixed(0)}% of collateral)
                </span>
              </div>
            </div>

            <Separator />

            <div className="grid grid-cols-2 gap-4">
              <div className="flex flex-col gap-1">
                <span className="text-xs text-muted-foreground">
                  Health (Our Feed · Hedge Trigger)
                </span>
                <span className="font-mono text-base font-semibold">
                  {loan.healthFeed !== null ? loan.healthFeed.toFixed(3) : "n/a"}
                </span>
                <span className="text-xs text-muted-foreground">
                  Trigger &lt; {loan.triggerHealth.toFixed(2)} · Release &ge;{" "}
                  {loan.releaseHealth.toFixed(2)}
                </span>
              </div>
              <div className="flex flex-col gap-1">
                <span className="text-xs text-muted-foreground">Health (Blend Mock Oracle)</span>
                <span className="font-mono text-base font-semibold">
                  {loan.healthBlend !== null ? loan.healthBlend.toFixed(3) : "n/a"}
                </span>
                <span className="text-xs text-muted-foreground">
                  Blend oracle prices XLM separately from our feed.
                </span>
              </div>
            </div>

            {unprotected && (
              <Alert>
                <AlertTitle>This Loan Is Not Hedged</AlertTitle>
                <AlertDescription>
                  Only the Loan Protection strategy opens a hedge. Collateral price moves still count toward this Mandate&apos;s loss limits.
                </AlertDescription>
              </Alert>
            )}

            {formError && (
              <Alert variant="destructive">
                <AlertTitle>Invalid Input</AlertTitle>
                <AlertDescription>{formError}</AlertDescription>
              </Alert>
            )}

            <Separator />

            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="close-loan-topup">Owner USDC Top-Up</FieldLabel>
                <InputGroup>
                  <InputGroupInput
                    id="close-loan-topup"
                    value={topUpUsdc}
                    onChange={(e) => setTopUpUsdc(e.target.value)}
                    inputMode="decimal"
                    disabled={busy}
                  />
                  <InputGroupAddon align="inline-end">
                    <InputGroupText>USDC</InputGroupText>
                  </InputGroupAddon>
                </InputGroup>
                <FieldDescription>
                  Repaid from liquid USDC, then from USDC supplied to Blend. Collateral returns straight to the owner.
                  {shortfall > 0n &&
                    ` The Mandate is ${formatUsdc(parseTokenAmount(shortfall), 2)} short, so a top-up is required. Hedge margin is not available until the hedge closes.`}
                </FieldDescription>
              </Field>
            </FieldGroup>
          </>
        ) : (
          <>
            <FieldGroup>
              <Field data-disabled={busy}>
                <FieldLabel htmlFor="open-loan-pool">Blend Pool</FieldLabel>
                <Select
                  items={pools.map((p) => ({ value: p.id, label: p.name }))}
                  value={selectedPool}
                  onValueChange={(v) => {
                    if (v) setPoolId(v);
                  }}
                  disabled={busy}
                >
                  <SelectTrigger id="open-loan-pool">
                    <SelectValue placeholder="Select Blend pool" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      {pools.map((p) => (
                        <SelectItem key={p.id} value={p.id}>
                          {p.name}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </Field>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field data-invalid={Boolean(formError)}>
                  <FieldLabel htmlFor="open-loan-collat">Collateral</FieldLabel>
                  <InputGroup>
                    <InputGroupInput
                      id="open-loan-collat"
                      aria-invalid={Boolean(formError)}
                      value={collateralXlm}
                      onChange={(e) => setCollateralXlm(e.target.value)}
                      inputMode="decimal"
                      disabled={busy}
                    />
                    <InputGroupAddon align="inline-end">
                      <InputGroupText>XLM</InputGroupText>
                    </InputGroupAddon>
                  </InputGroup>
                </Field>
                <Field data-invalid={Boolean(formError)}>
                  <FieldLabel htmlFor="open-loan-borrow">Borrow</FieldLabel>
                  <InputGroup>
                    <InputGroupInput
                      id="open-loan-borrow"
                      aria-invalid={Boolean(formError)}
                      value={borrowUsdc}
                      onChange={(e) => setBorrowUsdc(e.target.value)}
                      inputMode="decimal"
                      disabled={busy}
                    />
                    <InputGroupAddon align="inline-end">
                      <InputGroupText>USDC</InputGroupText>
                    </InputGroupAddon>
                  </InputGroup>
                </Field>
              </div>
              {formError && <FieldError>{formError}</FieldError>}
            </FieldGroup>
          </>
        )}
      </CardContent>
      {selectedStrategy && lending?.enabled && (
        <CardFooter className="flex justify-end">
          {loan ? (
            <Button
              type="button"
              variant="destructive"
              disabled={!hasOwner || busy}
              onClick={() => void handleCloseLoan()}
            >
              {pendingAction === "close-loan" ? (
                <Spinner data-icon="inline-start" />
              ) : (
                <ShieldOffIcon data-icon="inline-start" />
              )}
              Close Loan
            </Button>
          ) : (
            <Button
              type="button"
              disabled={!hasOwner || busy || selectedStrategy.lifecycle !== "Active" || !selectedPool}
              onClick={() => void handleOpenLoan()}
            >
              {pendingAction === "open-loan" ? (
                <Spinner data-icon="inline-start" />
              ) : (
                <ShieldPlusIcon data-icon="inline-start" />
              )}
              Open Loan
            </Button>
          )}
        </CardFooter>
      )}
    </Card>
  );
}
