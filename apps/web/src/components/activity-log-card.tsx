import { ExternalLinkIcon, FileTextIcon, ListChecksIcon, SparklesIcon } from "lucide-react";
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
import { Spinner } from "@/components/ui/spinner";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  shortAddress,
  txExplorerUrl,
  type ContractId,
  type DecisionView,
  type TxRecord,
} from "@/lib/wire";

interface ActivityLogCardProps {
  readonly decisions: readonly DecisionView[];
  readonly txs: readonly TxRecord[];
  readonly aiEnabled: boolean;
  readonly explainingDecisionId: string | null;
  readonly onExplainDecision: (mandateId: ContractId, decisionId: string) => Promise<void>;
}

function formatTime(unixSec: number): string {
  return new Date(unixSec * 1000).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

export function ActivityLogCard({
  decisions,
  txs,
  aiEnabled,
  explainingDecisionId,
  onExplainDecision,
}: ActivityLogCardProps) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Decision Log &amp; On-Chain Transactions</CardTitle>
        <CardDescription>
          Every strategy decision, pre-trade verdict, and Stellar testnet transaction (newest first).
        </CardDescription>
      </CardHeader>
      <CardContent>
        <Tabs defaultValue="decisions">
          <TabsList>
            <TabsTrigger value="decisions">
              Decisions ({decisions.length})
            </TabsTrigger>
            <TabsTrigger value="txs">
              Transactions ({txs.length})
            </TabsTrigger>
          </TabsList>

          <TabsContent value="decisions" className="pt-3">
            {decisions.length === 0 ? (
              <Empty>
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <ListChecksIcon />
                  </EmptyMedia>
                  <EmptyTitle>No decisions logged yet</EmptyTitle>
                  <EmptyDescription>
                    Start an agent on an armed Mandate to stream decisions in real time.
                  </EmptyDescription>
                </EmptyHeader>
              </Empty>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Time</TableHead>
                    <TableHead>Intent</TableHead>
                    <TableHead>Explanation &amp; Rationale</TableHead>
                    <TableHead>Verdict</TableHead>
                    <TableHead>Outcome</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {decisions.slice(0, 60).map((d) => {
                    const isExplaining = explainingDecisionId === d.id;
                    return (
                      <TableRow key={d.id}>
                        <TableCell className="font-mono text-xs text-muted-foreground">
                          {formatTime(d.at)}
                        </TableCell>
                        <TableCell>
                          <div className="flex flex-col gap-0.5">
                            <span className="font-mono text-xs font-medium">{d.intentSummary}</span>
                            {d.markProxy && <Badge variant="outline">Mark proxy · {d.markProxy}</Badge>}
                            {d.scenario && (
                              <Badge variant="outline">scenario:{d.scenario}</Badge>
                            )}
                          </div>
                        </TableCell>
                        <TableCell className="max-w-lg whitespace-normal text-xs">
                          <div className="flex flex-col gap-1">
                            {d.explanation && (
                              <div className="flex items-start gap-1.5">
                                {d.explanation.source === "ai" && (
                                  <Badge variant="secondary">AI</Badge>
                                )}
                                <span className="text-foreground">{d.explanation.text}</span>
                              </div>
                            )}
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-mono text-xs text-muted-foreground">
                                {d.rationale}
                              </span>
                              {aiEnabled && d.mandate && (
                                <Button
                                  type="button"
                                  size="xs"
                                  variant="ghost"
                                  disabled={explainingDecisionId !== null}
                                  onClick={() => void onExplainDecision(d.mandate!, d.id)}
                                >
                                  {isExplaining ? (
                                    <Spinner data-icon="inline-start" />
                                  ) : (
                                    <SparklesIcon data-icon="inline-start" />
                                  )}
                                  Explain
                                </Button>
                              )}
                            </div>
                          </div>
                        </TableCell>
                        <TableCell>
                          <Badge
                            variant={d.verdictKind === "allowed" ? "outline" : "destructive"}
                          >
                            {d.verdictKind}
                          </Badge>
                        </TableCell>
                        <TableCell>
                          <div className="flex flex-col gap-0.5 text-xs">
                            <div className="flex items-center gap-1.5">
                              <Badge
                                variant={
                                  d.txStatus === "FAILED"
                                    ? "destructive"
                                    : d.txStatus === "SUCCESS" || d.outcomeKind === "simulated"
                                      ? "default"
                                      : "secondary"
                                }
                              >
                                {d.txStatus ?? d.outcomeKind}
                              </Badge>
                              {d.txHash && (
                                <a
                                  href={txExplorerUrl(d.txHash)}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="inline-flex items-center gap-1 font-mono text-xs underline underline-offset-4"
                                >
                                  {shortAddress(d.txHash)}
                                  <ExternalLinkIcon className="size-3" />
                                </a>
                              )}
                            </div>
                            {d.outcomeError && (
                              <span className="text-destructive">{d.outcomeError}</span>
                            )}
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            )}
          </TabsContent>

          <TabsContent value="txs" className="pt-3">
            {txs.length === 0 ? (
              <Empty>
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <FileTextIcon />
                  </EmptyMedia>
                  <EmptyTitle>No transactions recorded yet</EmptyTitle>
                  <EmptyDescription>
                    Mandate deployments, deposits, mode changes, trades, heartbeats, and unwinds appear here.
                  </EmptyDescription>
                </EmptyHeader>
              </Empty>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Time</TableHead>
                    <TableHead>Action</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Transaction</TableHead>
                    <TableHead>Detail</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {txs.map((tx, idx) => (
                    <TableRow key={`${tx.hash}-${idx}`}>
                      <TableCell className="font-mono text-xs text-muted-foreground">
                        {formatTime(tx.at)}
                      </TableCell>
                      <TableCell className="text-xs font-medium">{tx.label}</TableCell>
                      <TableCell>
                        <Badge variant={tx.status === "SUCCESS" ? "default" : "destructive"}>
                          {tx.status}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <a
                          href={tx.explorerUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 font-mono text-xs underline underline-offset-4"
                        >
                          {shortAddress(tx.hash)}
                          <ExternalLinkIcon className="size-3" />
                        </a>
                      </TableCell>
                      <TableCell className="max-w-sm whitespace-normal text-xs text-muted-foreground">
                        {tx.error ? (
                          <span className="text-destructive">{tx.error}</span>
                        ) : tx.mandateId ? (
                          <span className="font-mono">{shortAddress(tx.mandateId)}</span>
                        ) : (
                          "—"
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </TabsContent>
        </Tabs>
      </CardContent>
    </Card>
  );
}
