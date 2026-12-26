import { StrategyPicker } from "@/components/strategy-picker";
import {
  PlayIcon,
  ShieldAlertIcon,
  ShieldCheckIcon,
  SquareIcon,
  WalletIcon,
} from "lucide-react";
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
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { cn } from "@/lib/utils";
import {
  formatPrice18,
  formatSignedUsdc,
  formatUsdc,
  shortAddress,
  type ContractId,
  type Mode,
  type StrategyHealth,
  type StrategyRow,
  type StrategyOption,
} from "@/lib/wire";

interface StrategyTableCardProps {
  readonly options: readonly StrategyOption[];
  readonly onStrategyChange: (id: ContractId, kind: string) => Promise<void>;
  readonly strategies: readonly StrategyRow[];
  readonly selectedMandateId: ContractId | null;
  readonly busy: boolean;
  readonly hasOwner: boolean;
  readonly onSelect: (mandateId: ContractId) => void;
  readonly onSetMode: (mandateId: ContractId, to: Mode) => Promise<void>;
  readonly onDeposit: (mandateId: ContractId, amountStroops: string) => Promise<void>;
  readonly onToggleAgent: (mandateId: ContractId, start: boolean) => Promise<void>;
}

function modeBadgeVariant(mode: Mode): "default" | "secondary" | "outline" | "destructive" {
  switch (mode) {
    case "Normal":
      return "default";
    case "ReduceOnly":
      return "secondary";
    case "Paused":
      return "outline";
    case "Stopped":
      return "destructive";
  }
}

function healthBadgeVariant(health: StrategyHealth): "default" | "secondary" | "outline" | "destructive" {
  switch (health) {
    case "ok":
      return "default";
    case "warning":
      return "secondary";
    case "critical":
      return "destructive";
    case "flat":
      return "outline";
  }
}

export function StrategyTableCard({
  strategies,
  options,
  onStrategyChange,
  selectedMandateId,
  busy,
  hasOwner,
  onSelect,
  onSetMode,
  onDeposit,
  onToggleAgent,
}: StrategyTableCardProps) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Active Mandates &amp; Strategies</CardTitle>
        <CardDescription>
          Select a Mandate to inspect its chart, scenario controls, heartbeat, and unwind state.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {strategies.length === 0 ? (
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <ShieldCheckIcon />
              </EmptyMedia>
              <EmptyTitle>No Mandates deployed yet</EmptyTitle>
              <EmptyDescription>
                Connect a wallet or click &ldquo;Use demo owner&rdquo;, then deploy a Mandate above to start trading under on-chain limits.
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Mandate</TableHead>
                <TableHead>Strategy</TableHead>
                <TableHead>Mode</TableHead>
                <TableHead>Lifecycle</TableHead>
                <TableHead>Equity / PnL</TableHead>
                <TableHead>Position</TableHead>
                <TableHead>Health</TableHead>
                <TableHead>Heartbeat</TableHead>
                <TableHead className="text-right">Controls</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {strategies.map((row) => {
                const isSelected = row.mandateId === selectedMandateId;
                const ledgersUntilLapse = Math.max(
                  0,
                  row.heartbeat.lapsesAtLedger - row.heartbeat.currentLedger,
                );
                const isActive = row.lifecycle === "Active";

                return (
                  <TableRow
                    key={row.mandateId}
                    data-state={isSelected ? "selected" : undefined}
                    className="cursor-pointer"
                    onClick={() => onSelect(row.mandateId)}
                  >
                    <TableCell>
                      <div className="flex flex-col gap-0.5">
                        <span className="font-mono text-xs font-medium">
                          {shortAddress(row.mandateId)}
                        </span>
                        <div className="flex items-center gap-1.5">
                          <span className="text-xs text-muted-foreground">
                            {row.runMode}
                          </span>
                          {row.agentStatus === "errored" && (
                            <Badge variant="destructive" title={row.agentError ?? "Agent stopped with error"}>
                              Errored
                            </Badge>
                          )}
                        </div>
                        {row.agentError && (
                          <span
                            className="max-w-[200px] truncate text-[11px] text-destructive"
                            title={row.agentError}
                          >
                            {row.agentError}
                          </span>
                        )}
                      </div>
                    </TableCell>
                    <TableCell onClick={event => event.stopPropagation()}>
                      {!row.agentRunning && !row.position && isActive ? (
                        <StrategyPicker
                          id={`strategy-${row.mandateId}`}
                          label={`Strategy for ${shortAddress(row.mandateId)}`}
                          options={options}
                          value={row.strategyKind}
                          onChange={kind => void onStrategyChange(row.mandateId, kind)}
                          disabled={busy}
                        />
                      ) : options.find(option => option.id === row.strategyKind)?.name ?? row.strategy}
                    </TableCell>
                    <TableCell>
                      <Badge variant={modeBadgeVariant(row.mode)}>{row.mode}</Badge>
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-col gap-1">
                        <Badge variant={row.lifecycle === "Active" ? "outline" : "destructive"}>
                          {row.lifecycle}
                        </Badge>
                        {row.unwindable && (
                          <Badge variant="destructive">{row.unwindable}</Badge>
                        )}
                      </div>
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-col gap-0.5 font-mono text-xs">
                        <span>{formatUsdc(row.equity, 2)}</span>
                        {row.lifecycle === "Unwound" ? (
                          <span className="text-muted-foreground">Paid to Owner</span>
                        ) : (
                          <span
                            className={cn(
                              row.pnl < 0n ? "text-destructive" : "text-muted-foreground",
                            )}
                          >
                            {formatSignedUsdc(row.pnl, 2)}
                          </span>
                        )}
                      </div>
                    </TableCell>
                    <TableCell>
                      {row.position ? (
                        <div className="flex flex-col gap-0.5 font-mono text-xs">
                          <span>
                            {row.position.side.toUpperCase()} {formatUsdc(row.position.notional, 2)}
                          </span>
                          <span className="text-muted-foreground">
                            entry {formatPrice18(row.position.entryPrice, 4)} · uPnL{" "}
                            {formatSignedUsdc(row.position.unrealizedPnl, 2)}
                          </span>
                        </div>
                      ) : (
                        <span className="text-xs text-muted-foreground">Flat</span>
                      )}
                    </TableCell>
                    <TableCell>
                      <Badge variant={healthBadgeVariant(row.health)}>{row.health}</Badge>
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-col gap-0.5 font-mono text-xs">
                        <span>
                          {row.heartbeat.sending ? "Sending" : "Stopped"} · {ledgersUntilLapse}L left
                        </span>
                        <span className="text-muted-foreground">
                          last #{row.heartbeat.lastLedger}
                        </span>
                      </div>
                    </TableCell>
                    <TableCell
                      className="text-right"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div className="flex flex-wrap items-center justify-end gap-1.5">
                        {isActive && row.equity === 0n && (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={!hasOwner || busy}
                            onClick={() => void onDeposit(row.mandateId, "200000000")}
                          >
                            <WalletIcon data-icon="inline-start" />
                            Deposit 20 USDC
                          </Button>
                        )}
                        {isActive && row.mode !== "Normal" && (
                          <Button
                            size="sm"
                            variant="default"
                            disabled={!hasOwner || busy}
                            onClick={() => void onSetMode(row.mandateId, "Normal")}
                          >
                            <ShieldCheckIcon data-icon="inline-start" />
                            Arm
                          </Button>
                        )}
                        {isActive && row.mode !== "Stopped" && (
                          <Button
                            size="sm"
                            variant="destructive"
                            disabled={!hasOwner || busy}
                            onClick={() => void onSetMode(row.mandateId, "Stopped")}
                          >
                            <ShieldAlertIcon data-icon="inline-start" />
                            Stop
                          </Button>
                        )}
                        {isActive && (
                          <Button
                            size="sm"
                            variant={row.agentRunning ? "secondary" : "outline"}
                            disabled={busy}
                            onClick={() => void onToggleAgent(row.mandateId, !row.agentRunning)}
                          >
                            {row.agentRunning ? (
                              <>
                                <SquareIcon data-icon="inline-start" />
                                Stop Agent
                              </>
                            ) : (
                              <>
                                <PlayIcon data-icon="inline-start" />
                                Start Agent
                              </>
                            )}
                          </Button>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}
