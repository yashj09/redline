import { ArrowDownToLineIcon, ExternalLinkIcon, LandmarkIcon } from "lucide-react";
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
import { Spinner } from "@/components/ui/spinner";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  contractExplorerUrl,
  formatUsdc,
  shortAddress,
  type ContractId,
  type RunMode,
  type StrategyRow,
} from "@/lib/wire";

interface IdleMarginCardProps {
  readonly runMode: RunMode;
  readonly selectedStrategy: StrategyRow | null;
  readonly hasOwner: boolean;
  readonly busy: boolean;
  readonly pendingPool: ContractId | null;
  readonly onRecallIdle: (mandateId: ContractId, pool: ContractId) => Promise<void>;
}

export function IdleMarginCard({
  runMode,
  selectedStrategy,
  hasOwner,
  busy,
  pendingPool,
  onRecallIdle,
}: IdleMarginCardProps) {
  const lending = selectedStrategy?.lending ?? null;
  const unavailableReason =
    runMode !== "live"
      ? "Idle margin lending uses live Blend Testnet pools. Start the console with pnpm demo:live to supply or recall USDC."
      : !selectedStrategy
        ? "Deploy and select a live Mandate to inspect idle margin supply."
        : !lending?.enabled
          ? "This Mandate was deployed without Blend lending venues in its allowlist. Enable Blend Pools in Mandate Setup when deploying."
          : null;

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center justify-between gap-2">
          <div className="flex flex-col gap-1">
            <CardTitle>Idle Margin</CardTitle>
            <CardDescription>
              Uncommitted USDC earns supply yield in Blend, with 1 USDC kept liquid. While the agent runs in Normal mode, it supplies recalled USDC again.
            </CardDescription>
          </div>
          {lending?.enabled && (
            <Badge variant={lending.totalIdleSupplied > 0n ? "default" : "outline"}>
              {lending.totalIdleSupplied > 0n ? "Earning" : "Liquid only"}
            </Badge>
          )}
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {unavailableReason || !selectedStrategy || !lending ? (
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <LandmarkIcon />
              </EmptyMedia>
              <EmptyTitle>Idle Margin Unavailable</EmptyTitle>
              <EmptyDescription>{unavailableReason}</EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-4">
              <div className="flex flex-col gap-1">
                <span className="text-xs text-muted-foreground">Liquid in Mandate</span>
                <span className="font-mono text-base font-semibold">
                  {formatUsdc(lending.liquidUsdc, 2)}
                </span>
              </div>
              <div className="flex flex-col gap-1">
                <span className="text-xs text-muted-foreground">Supplied to Blend</span>
                <span className="font-mono text-base font-semibold">
                  {formatUsdc(lending.totalIdleSupplied, 2)}
                </span>
              </div>
            </div>

            <Separator />

            {lending.idleSupplies.length === 0 ? (
              <Empty>
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <LandmarkIcon />
                  </EmptyMedia>
                  <EmptyTitle>No Idle USDC Supplied</EmptyTitle>
                  <EmptyDescription>
                    When the Mandate is Normal, flat, and holds above 2 USDC, the runner supplies excess USDC to Blend automatically.
                  </EmptyDescription>
                </EmptyHeader>
              </Empty>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Pool</TableHead>
                    <TableHead>Supplied</TableHead>
                    <TableHead>Supply APR</TableHead>
                    <TableHead>
                      <span className="sr-only">Recall</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {lending.idleSupplies.map((row) => {
                    const isRecalling = pendingPool === row.pool;
                    return (
                      <TableRow key={row.pool}>
                        <TableCell>
                          <a
                            href={contractExplorerUrl(row.pool)}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 font-medium text-primary underline-offset-4 hover:underline"
                          >
                            <span>{row.poolName}</span>
                            <ExternalLinkIcon className="size-3" />
                          </a>
                          <div className="font-mono text-xs text-muted-foreground">
                            {shortAddress(row.pool)}
                          </div>
                        </TableCell>
                        <TableCell className="font-mono text-xs">
                          {formatUsdc(row.amount, 2)}
                        </TableCell>
                        <TableCell>
                          <Badge variant="secondary">
                            {row.supplyAprPct !== null ? `${row.supplyAprPct.toFixed(2)}%` : "n/a"}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-right">
                          <Button
                            type="button"
                            size="icon-sm"
                            variant="outline"
                            aria-label={`Recall all USDC from ${row.poolName}`}
                            title="Recall all"
                            disabled={
                              !hasOwner || busy || selectedStrategy.lifecycle === "Unwound"
                            }
                            onClick={() => void onRecallIdle(selectedStrategy.mandateId, row.pool)}
                          >
                            {isRecalling ? (
                              <Spinner />
                            ) : (
                              <ArrowDownToLineIcon />
                            )}
                          </Button>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
