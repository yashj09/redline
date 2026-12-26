import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { Field, FieldLabel } from "@/components/ui/field";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { formatPrice18, shortAddress, type DecisionView, type TxRecord } from "@/lib/wire";
import { actOf } from "@/practice/acts";
import { ActionButton } from "./action-button";
import { Block } from "./block";
import { TxHashLink, TxLink } from "./tx-link";
import type { ConsoleActions } from "./use-actions";
import type { ConsoleData } from "./use-console";
import { clockTime, txWords } from "./words";

interface LogTabProps {
  readonly data: ConsoleData;
  readonly actions: ConsoleActions;
}

export function LogTab({ data: { decisions, state, meta }, actions }: LogTabProps) {
  const [idle, setIdle] = useState(false);
  const acted = decisions.filter(({ intentKind }) => intentKind !== "hold");
  const shown = idle ? decisions : acted;

  return (
    <>
      <Block title="Decisions" text="What the agent chose, and whether your rules let it. Newest first.">
        <Field orientation="horizontal">
          <Switch id="log-idle" checked={idle} onCheckedChange={setIdle} />
          <FieldLabel htmlFor="log-idle">
            Include the times it did nothing ({decisions.length - acted.length})
          </FieldLabel>
        </Field>
        {shown.length === 0 ? (
          <Empty>
            <EmptyHeader>
              <EmptyTitle>Nothing yet</EmptyTitle>
              <EmptyDescription>
                {decisions.length > 0 ? "The agent is watching and has not acted." : "Start an agent and its decisions show up here."}
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Time</TableHead>
                <TableHead>Decision</TableHead>
                <TableHead>Your rules</TableHead>
                <TableHead>Result</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {shown.map((decision) => (
                <DecisionRow key={decision.id} decision={decision} actions={actions} canExplain={Boolean(meta?.ai.enabled)} />
              ))}
            </TableBody>
          </Table>
        )}
      </Block>
      <Block title="Transactions" text="Everything sent for any account. Newest first.">
        <Transactions txs={state?.txs ?? []} />
      </Block>
    </>
  );
}

interface DecisionRowProps {
  readonly decision: DecisionView;
  readonly actions: ConsoleActions;
  readonly canExplain: boolean;
}

function DecisionRow({ decision, actions, canExplain }: DecisionRowProps) {
  const act = actOf(decision);
  const { explanation, mandate, verdictKind, verdictDetail, txHash, txStatus, outcomeError } = decision;
  const blocked = verdictKind === "blocked";
  return (
    <TableRow>
      <TableCell className="text-muted-foreground tabular-nums">
        {clockTime(decision.at)}
        <span className="block text-sm">{formatPrice18(decision.price)}</span>
      </TableCell>
      <TableCell className="min-w-72 whitespace-normal">
        <b className="font-bold">{act ? `${act.did} ${act.why}` : decision.intentKind === "hold" ? "Did nothing." : decision.intentSummary}</b>
        {explanation?.source === "ai" && <span className="mt-1 block">{explanation.text}</span>}
        <span className="mt-1 block font-mono text-xs break-words text-muted-foreground">{decision.rationale}</span>
        {canExplain && mandate && explanation?.source !== "ai" && (
          <ActionButton
            size="xs"
            variant="outline"
            className="mt-2"
            disabled={actions.busy !== null}
            running={actions.busy === `explain-${decision.id}`}
            onClick={() => void actions.explain(mandate, decision.id)}
          >
            Explain it
          </ActionButton>
        )}
      </TableCell>
      <TableCell className="max-w-64 whitespace-normal">
        <span className={cn(blocked && "font-bold text-line")}>{blocked ? "Refused" : "Allowed"}</span>
        {blocked && <span className="block text-sm text-muted-foreground">{verdictDetail}</span>}
      </TableCell>
      <TableCell className="max-w-64 whitespace-normal">
        {txHash ? <TxHashLink hash={txHash} /> : OUTCOMES[decision.outcomeKind] ?? decision.outcomeKind}
        {txStatus === "FAILED" && <span className="block font-bold text-line">Failed</span>}
        {outcomeError && <span className="block text-sm text-muted-foreground">{outcomeError}</span>}
      </TableCell>
    </TableRow>
  );
}

const OUTCOMES: Readonly<Record<string, string>> = {
  simulated: "Practice fill",
  shadow: "Logged only",
  logged: "Logged only",
  skipped: "Nothing sent",
};

function Transactions({ txs }: { readonly txs: readonly TxRecord[] }) {
  if (txs.length === 0) {
    return (
      <Empty>
        <EmptyHeader>
          <EmptyTitle>Nothing sent yet</EmptyTitle>
          <EmptyDescription>New accounts, deposits, trades and check-ins show up here.</EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Time</TableHead>
          <TableHead>What</TableHead>
          <TableHead>Account</TableHead>
          <TableHead>Transaction</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {txs.map((tx, index) => (
          <TableRow key={`${tx.hash}-${index}`}>
            <TableCell className="text-muted-foreground tabular-nums">{clockTime(tx.at)}</TableCell>
            <TableCell className="whitespace-normal">
              {txWords(tx.label)}
              {tx.status === "FAILED" && <Badge variant="outline" className="ml-2 border-line text-line">Refused</Badge>}
              {tx.error && <span className="block text-sm text-muted-foreground">{tx.error}</span>}
            </TableCell>
            <TableCell>{tx.mandateId ? shortAddress(tx.mandateId) : "\u2013"}</TableCell>
            <TableCell>
              <TxLink tx={tx} />
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
