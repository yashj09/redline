import { useMemo } from "react";
import type { Account } from "@/app/account";
import { nameOf } from "@/app/account-words";
import { thoughtOf } from "@/app/agent-numbers";
import { useOwner } from "@/app/context";
import { fuseSeconds } from "@/app/fuse";
import { askLine, TAG_NAMES } from "@/app/log-lines";
import { DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Progress } from "@/components/ui/progress";
import { Table, TableBody, TableCell, TableRow } from "@/components/ui/table";
import { shortUsd, usd } from "@/lib/money";
import { CHECKED_CONTRACT_URL } from "@/lib/proof";
import { clockTime } from "@/lib/time";
import { contractExplorerUrl, tokenAmountToNumber } from "@/lib/units";
import { cn } from "@/lib/utils";
import { LINE_TONES } from "@/terminal/line-tones";
import { ExplorerLink } from "@/terminal/links";
import { Row, Rows } from "@/terminal/rows";
import { useTerminal } from "@/terminal/terminal-context";
import { useNow } from "@/terminal/use-store";

/** Every number behind the Dashboard: what the agent reads, each rule and who enforces it, the contracts, and the whole log. */
export function Details({ account }: { readonly account: Account }) {
  const { view, live } = useOwner();
  const { market: { ledger } } = useTerminal();
  const { latest, options, state } = view;
  const { position, strategyKind, agentRunning } = account.row;
  const thought = latest && agentRunning ? thoughtOf(latest, strategyKind, position?.side ?? null) : null;
  return (
    <>
      <DialogHeader>
        <DialogTitle>{nameOf(account, options)}, in detail</DialogTitle>
        <DialogDescription>
          {thought ? `Fixed rules decide every trade, every ${state && state.clockSpeed > 1 ? "5 seconds on its own clock" : "5 seconds"}.` : "It is not running, so it decides nothing."} It can lose money. It can’t raise its limit or move your money out.
        </DialogDescription>
      </DialogHeader>
      <div className="grid gap-x-10 gap-y-5 lg:grid-cols-2">
        <Part title="What it reads">
          {thought ? (
            <Rows>
              {thought.numbers.map(({ name, value, note }) => (
                <Row key={name} name={<span className="first-letter:uppercase">{name}</span>}>{value} {note && <span className="text-muted-foreground">{note}</span>}</Row>
              ))}
              <Row name="Decision"><b className="font-bold">{thought.word}</b></Row>
            </Rows>
          ) : <p className="text-muted-foreground">Nothing now.</p>}
        </Part>
        <Part title="Contracts">
          <Rows>
            <Row name="This account">
              {live ? <ExplorerLink href={contractExplorerUrl(account.id)}>on Stellar testnet</ExplorerLink> : <span className="text-brake">practice, only in this page</span>}
            </Row>
            <Row name="The one the test asks"><ExplorerLink href={CHECKED_CONTRACT_URL}>on Stellar testnet</ExplorerLink></Row>
            <Row name="Testnet ledger">{ledger ?? "\u2014"}</Row>
            {position && <Row name="Behind the trade">{usd(tokenAmountToNumber(position.margin))}</Row>}
          </Rows>
        </Part>
        <Part title="Each rule, and who enforces it" className="lg:col-span-2"><Rules account={account} /></Part>
        <Part title="Log, newest first" className="lg:col-span-2"><Log /></Part>
      </div>
    </>
  );
}

function Part({ title, className, children }: { readonly title: string; readonly className?: string; readonly children: React.ReactNode }) {
  return (
    <section className={cn("min-w-0", className)}>
      <h3 className="mb-1 text-base font-semibold">{title}</h3>
      {children}
    </section>
  );
}

const times = (leverage: number): string => `${leverage.toFixed(1).replace(/\.0$/, "")}×`;

function Rules({ account }: { readonly account: Account }) {
  const { state } = useOwner().view;
  const now = useNow(200);
  const { inMarket, limit, row, silenceAllowed, lost, brakeSetAt, status } = account;
  const [leverage, most] = [row.usage.leverageBps / 10_000, row.limits.maxLeverageBps / 10_000];
  const left = fuseSeconds(account, state?.clockSpeed ?? 1, now);
  const rules = [
    { name: "In the market", share: inMarket / limit, value: `${usd(inMarket)} / ${shortUsd(limit)}`, by: "contract" },
    { name: "Leverage", share: leverage / most, value: `${times(leverage)} / ${times(most)}`, by: "contract" },
    { name: "Check-in", share: left / silenceAllowed, value: status === "closed" ? "closed" : left > 0 ? `${Math.ceil(left)}s left` : "anyone can close", by: "contract" },
    { name: "Loss", share: lost / brakeSetAt, value: `${usd(lost)} / ${usd(brakeSetAt)}`, by: "agent" },
  ] as const;
  return (
    <Table>
      <TableBody>
        {rules.map(({ name, share, value, by }) => (
          <TableRow key={name}>
            <TableCell className="px-0">{name}</TableCell>
            <TableCell className="w-full max-sm:hidden">
              <Progress variant={by} size="row" aria-label={`${name}, share used`} value={Math.round(Math.min(1, Math.max(0, share)) * 1_000) / 10} />
            </TableCell>
            <TableCell className="text-right">{value}</TableCell>
            <TableCell className={cn("px-0 text-right text-xs", by === "agent" ? "text-brake" : "text-line")}>{by === "agent" ? "The agent" : "The contract"}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

function Log() {
  const { lines, asked } = useOwner().view;
  const all = useMemo(() => [...lines, ...asked.map(askLine)].sort((a, b) => a.at - b.at).reverse(), [lines, asked]);
  return (
    <ol role="log" aria-live="off" aria-label="What the agent and the contract did" tabIndex={0} className="max-h-64 scroll-thin overflow-y-auto rounded-lg border bg-card px-3 py-2">
      {all.length === 0 && <li className="text-muted-foreground">Nothing has happened yet.</li>}
      {all.map(({ id, at, tag, text, times: often, refused }) => (
        <li key={id} className="grid grid-cols-[4.5rem_5rem_minmax(0,1fr)] gap-x-2 text-xs leading-5 max-sm:grid-cols-[4.5rem_1fr]">
          <time className="text-muted-foreground">{clockTime(at, true)}</time>
          <span className={refused ? "text-line" : LINE_TONES[tag]}>{refused ? "Refused" : TAG_NAMES[tag]}</span>
          <span className={cn("max-sm:col-span-2", refused ? "text-line" : "text-soft")}>{text}{often !== undefined && ` ×${often}`}</span>
        </li>
      ))}
    </ol>
  );
}
