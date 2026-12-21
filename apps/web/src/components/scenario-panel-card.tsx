import {
  AlertTriangleIcon,
  ExternalLinkIcon,
  FlameIcon,
  RadioIcon,
  TrendingDownIcon,
  TrendingUpIcon,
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
import { Separator } from "@/components/ui/separator";
import { Spinner } from "@/components/ui/spinner";
import { shortAddress, type StrategyRow, type TxRecord } from "@/lib/wire";

interface ScenarioPanelCardProps {
  readonly activeScenario: string | null;
  readonly selectedStrategy: StrategyRow | null;
  readonly busy: boolean;
  readonly forceOpenPending: boolean;
  readonly lastForceOpen: { readonly tx: TxRecord; readonly contractErrorCode: number | null } | null;
  readonly onScenario: (name: string | null) => Promise<void>;
  readonly onForceOpen: () => Promise<void>;
}

export function ScenarioPanelCard({
  activeScenario,
  selectedStrategy,
  busy,
  forceOpenPending,
  lastForceOpen,
  onScenario,
  onForceOpen,
}: ScenarioPanelCardProps) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Demo Scenarios &amp; On-Chain Gate</CardTitle>
        <CardDescription>
          Override the live price feed with a labelled scenario anchored to spot, or test the Mandate contract gate directly.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {activeScenario && (
          <Alert variant="destructive">
            <AlertTriangleIcon />
            <AlertTitle>Labelled Demo Scenario Active: {activeScenario}</AlertTitle>
            <AlertDescription>
              Prices are a deliberate demo scenario anchored at the live spot price, not the live market feed.
            </AlertDescription>
          </Alert>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant={activeScenario === "rally" ? "default" : "outline"}
            disabled={busy}
            onClick={() => void onScenario("rally")}
          >
            <TrendingUpIcon data-icon="inline-start" />
            Rally XLM +3%
          </Button>
          <Button
            type="button"
            variant={activeScenario === "crash" ? "destructive" : "outline"}
            disabled={busy}
            onClick={() => void onScenario("crash")}
          >
            <TrendingDownIcon data-icon="inline-start" />
            Crash XLM -15%
          </Button>
          <Button
            type="button"
            variant="secondary"
            disabled={busy || activeScenario === null}
            onClick={() => void onScenario(null)}
          >
            <RadioIcon data-icon="inline-start" />
            Back to live price
          </Button>
        </div>

        <Separator />

        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-col gap-0.5">
              <span className="text-sm font-medium">On-Chain Mandate Gate Probe</span>
              <span className="text-xs text-muted-foreground">
                Skips the off-chain verdict and submits an open directly to the Mandate contract.
              </span>
            </div>
            <Button
              type="button"
              variant="destructive"
              disabled={!selectedStrategy || busy}
              onClick={() => void onForceOpen()}
            >
              {forceOpenPending ? <Spinner data-icon="inline-start" /> : <FlameIcon data-icon="inline-start" />}
              Try a trade anyway
            </Button>
          </div>

          {lastForceOpen && (
            <Alert variant={lastForceOpen.tx.status === "FAILED" ? "destructive" : "default"}>
              <AlertTriangleIcon />
              <AlertTitle className="flex flex-wrap items-center gap-2">
                <span>Forced Open Result</span>
                <Badge
                  variant={lastForceOpen.tx.status === "FAILED" ? "destructive" : "default"}
                >
                  {lastForceOpen.tx.status}
                </Badge>
              </AlertTitle>
              <AlertDescription className="flex flex-col gap-1">
                <span>
                  {lastForceOpen.tx.error ?? "Transaction succeeded on-chain."}
                </span>
                <a
                  href={lastForceOpen.tx.explorerUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 font-mono text-xs underline underline-offset-4"
                >
                  {shortAddress(lastForceOpen.tx.hash)}
                  <ExternalLinkIcon className="size-3" />
                </a>
              </AlertDescription>
            </Alert>
          )}
        </div>
      </CardContent>
      <CardFooter className="text-xs text-muted-foreground">
        {selectedStrategy
          ? `Targeting Mandate ${shortAddress(selectedStrategy.mandateId)} (Mode: ${selectedStrategy.mode}).`
          : "Deploy or select a Mandate to probe the on-chain gate."}
      </CardFooter>
    </Card>
  );
}
