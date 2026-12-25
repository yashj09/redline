import {
  ExternalLinkIcon,
  HeartOffIcon,
  HeartPulseIcon,
  ShieldCheckIcon,
  UserCheckIcon,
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
import { Spinner } from "@/components/ui/spinner";
import {
  formatUsdc,
  shortAddress,
  type StrategyRow,
  type UnwindResult,
} from "@/lib/wire";

interface UnwindPanelCardProps {
  readonly selectedStrategy: StrategyRow | null;
  readonly busy: boolean;
  readonly lastUnwind: UnwindResult | null;
  readonly onToggleHeartbeat: (sending: boolean) => Promise<void>;
  readonly onStrangerUnwind: () => Promise<void>;
}

export function UnwindPanelCard({
  selectedStrategy,
  busy,
  lastUnwind,
  onToggleHeartbeat,
  onStrangerUnwind,
}: UnwindPanelCardProps) {
  const hb = selectedStrategy?.heartbeat;
  const ledgersRemaining = hb ? Math.max(0, hb.lapsesAtLedger - hb.currentLedger) : 0;
  const canUnwind = Boolean(selectedStrategy?.unwindable);

  return (
    <Card>
      <CardHeader>
        <CardTitle>Heartbeat &amp; Permissionless Unwind</CardTitle>
        <CardDescription>
          Stop the agent heartbeat to simulate a dead agent. Once the ledger window lapses, any stranger can unwind and return funds to the owner.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {!selectedStrategy || !hb ? (
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <HeartPulseIcon />
              </EmptyMedia>
              <EmptyTitle>No Mandate selected</EmptyTitle>
              <EmptyDescription>
                Deploy or select a Mandate to monitor heartbeat liveness and trigger a permissionless unwind.
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="flex flex-col gap-1 rounded-lg border border-border p-2.5">
                <span className="text-xs text-muted-foreground">Heartbeat</span>
                <Badge variant={hb.sending ? "default" : "destructive"}>
                  {hb.sending ? "Sending" : "Stopped"}
                </Badge>
              </div>
              <div className="flex flex-col gap-1 rounded-lg border border-border p-2.5">
                <span className="text-xs text-muted-foreground">Last / Current</span>
                <span className="font-mono text-xs font-medium">
                  #{hb.lastLedger} / #{hb.currentLedger}
                </span>
              </div>
              <div className="flex flex-col gap-1 rounded-lg border border-border p-2.5">
                <span className="text-xs text-muted-foreground">Lapses At</span>
                <span className="font-mono text-xs font-medium">
                  #{hb.lapsesAtLedger} ({ledgersRemaining}L)
                </span>
              </div>
              <div className="flex flex-col gap-1 rounded-lg border border-border p-2.5">
                <span className="text-xs text-muted-foreground">Unwindable</span>
                <Badge variant={selectedStrategy.unwindable ? "destructive" : "outline"}>
                  {selectedStrategy.lifecycle === "Unwound" ? "Unwound" : (selectedStrategy.unwindable ?? "Not yet")}
                </Badge>
              </div>
            </div>

            <Separator />

            <div className="flex flex-wrap items-center gap-2">
              {hb.sending ? (
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy || selectedStrategy.lifecycle === "Unwound"}
                  onClick={() => void onToggleHeartbeat(false)}
                >
                  <HeartOffIcon data-icon="inline-start" />
                  Stop heartbeat
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="secondary"
                  disabled={busy || selectedStrategy.lifecycle === "Unwound"}
                  onClick={() => void onToggleHeartbeat(true)}
                >
                  <HeartPulseIcon data-icon="inline-start" />
                  Resume heartbeat
                </Button>
              )}

              <Button
                type="button"
                variant="destructive"
                disabled={!canUnwind || busy}
                onClick={() => void onStrangerUnwind()}
              >
                {busy ? (
                  <Spinner data-icon="inline-start" />
                ) : (
                  <UserCheckIcon data-icon="inline-start" />
                )}
                Unwind as a stranger
              </Button>
            </div>
          </>
        )}

        {lastUnwind && (
          <Alert>
            <ShieldCheckIcon />
            <AlertTitle className="flex flex-wrap items-center gap-2">
              <span>Unwind Confirmed ({lastUnwind.reason})</span>
              <Badge variant="default">{lastUnwind.tx.status}</Badge>
            </AlertTitle>
            <AlertDescription className="flex flex-col gap-1 font-mono text-xs">
              <span>Stranger caller: {shortAddress(lastUnwind.stranger)}</span>
              <span>
                Owner USDC: {formatUsdc(lastUnwind.ownerBalanceBefore, 2)} &rarr;{" "}
                {formatUsdc(lastUnwind.ownerBalanceAfter, 2)} (+
                {formatUsdc(lastUnwind.returnedToOwner, 2)}, bounty{" "}
                {formatUsdc(lastUnwind.bountyPaid, 2)})
              </span>
              <a
                href={lastUnwind.tx.explorerUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 underline underline-offset-4"
              >
                {shortAddress(lastUnwind.tx.hash)}
                <ExternalLinkIcon className="size-3" />
              </a>
            </AlertDescription>
          </Alert>
        )}
      </CardContent>
      <CardFooter className="text-xs text-muted-foreground">
        Feed publisher stays online independently so any stranger can submit a fresh signed report to unwind.
      </CardFooter>
    </Card>
  );
}
