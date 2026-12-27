import { ActivityIcon, ChevronRightIcon, ClockIcon, GaugeIcon, SlidersHorizontalIcon } from "lucide-react";
import type { Account } from "@/app/account";
import { useOwner } from "@/app/context";
import { doingOf } from "@/app/doing";
import { fuseSeconds } from "@/app/fuse";
import { tradesOf } from "@/app/history";
import { closedAt } from "@/app/history-words";
import { Button } from "@/components/ui/button";
import { shortUsd, signedUsd, usd, xlmPrice } from "@/lib/money";
import { price18ToNumber, tokenAmountToNumber } from "@/lib/units";
import { cn } from "@/lib/utils";
import { Panel } from "@/terminal/panel";
import { Row, Rows } from "@/terminal/rows";
import { useTerminal } from "@/terminal/terminal-context";
import { useNow } from "@/terminal/use-store";

const DOING = { gain: "text-gain", brake: "text-brake", muted: "text-muted-foreground" } as const;

/** The money, what it is in, what the agent is doing with it, and what can stop that. */
export function AccountPanel() {
  const { view, live } = useOwner();
  const { show } = useTerminal();
  const { current } = view.accounts;
  return (
    <Panel
      area="account"
      className="max-lg:min-h-55"
      title={live ? "Account" : "Practice account"}
      note={
        <Button variant="link" size="inline" disabled={!current} onClick={() => show("manage")}>
          <SlidersHorizontalIcon data-icon="inline-start" />
          Manage
        </Button>
      }
    >
      {current ? <Holding account={current} /> : (
        <p className="px-5 py-4 text-soft max-lg:px-3.5">
          {view.offline ? "The agent isn\u2019t answering, so there is nothing to show." : live ? "Your money shows here once you set up an agent." : "The agent is starting in this page."}
        </p>
      )}
    </Panel>
  );
}

function Holding({ account }: { readonly account: Account }) {
  const { view } = useOwner();
  const { show } = useTerminal();
  const { worth, result, since } = account;
  const { title, text, tone } = doingOf(account, view.latest);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <dl className="grid grid-cols-2 gap-3 px-5 pt-4 pb-3 max-lg:px-3.5 max-lg:pt-2.5 max-lg:pb-2 short:pt-2.5 short:pb-1.5 shorter:pt-1.5 shorter:pb-0">
        <div>
          <dt className="text-xs text-muted-foreground">Equity</dt>
          <dd className="text-figure">{usd(worth)}</dd>
        </div>
        <div className="text-right">
          <dt className="text-xs text-muted-foreground">Result since {since}</dt>
          <dd className="text-figure"><span className={cn(result >= 0.005 && "text-gain")}>{signedUsd(result)}</span></dd>
        </div>
      </dl>
      <Rows className="px-5 pb-3 max-lg:hidden short:pb-1.5 shorter:pb-1"><Position account={account} /></Rows>
      <section className="flex flex-1 flex-col gap-1.5 border-t px-5 py-4 max-lg:gap-0.5 max-lg:px-3.5 max-lg:py-2.5 short:gap-0.5 short:py-2 shorter:py-1">
        <h3 className="flex items-center gap-2 text-lg max-lg:text-sm max-lg:font-semibold">
          <ActivityIcon aria-hidden="true" className={cn("size-4.5 max-lg:size-4", DOING[tone])} />
          {title}
          <Button variant="link" size="inline" className="ml-auto text-xs tracking-normal" onClick={() => show("details")}>
            Details
            <ChevronRightIcon data-icon="inline-end" />
          </Button>
        </h3>
        <p className="min-h-10 text-pretty text-soft max-lg:min-h-9 max-lg:text-xs">{text}</p>
      </section>
      <Guards account={account} />
    </div>
  );
}

/** The open trade, or how the last one went. */
function Position({ account: { row, inMarket } }: { readonly account: Account }) {
  const { view } = useOwner();
  const { position, usage, limits, mandateId } = row;
  const times = (bps: number) => (bps / 10_000).toFixed(1).replace(/\.0$/, "");
  const leverage = (
    <Row name="Leverage">{times(usage.leverageBps)}× <span className="text-muted-foreground">/ {times(limits.maxLeverageBps)}× max</span></Row>
  );
  if (position) {
    const [size, entry, made] = [tokenAmountToNumber(position.notional), price18ToNumber(position.entryPrice), tokenAmountToNumber(position.unrealizedPnl)];
    return (
      <>
        <Row name="Position"><span className="capitalize">{position.side}</span> · {(size / entry).toFixed(1)} XLM</Row>
        <Row name="Entry price">{xlmPrice(entry)}</Row>
        <Row name="Unrealized"><span className={made >= 0.005 ? "text-gain" : undefined}>{signedUsd(made)}</span></Row>
        <Row name="Margin" className="shorter:hidden">{usd(tokenAmountToNumber(position.margin))}</Row>
        {leverage}
      </>
    );
  }
  const txs = view.state?.txs.filter((tx) => tx.mandateId === mandateId) ?? [];
  const last = tradesOf(view.log.acts, closedAt(txs)).findLast(({ to }) => to !== null);
  return (
    <>
      <Row name="Position">None open</Row>
      <Row name="Last exit">{last?.exit != null ? xlmPrice(last.exit) : "\u2014"}</Row>
      <Row name="Last trade">{last?.made != null ? <>{signedUsd(last.made)} <span className="text-muted-foreground">before fees</span></> : "\u2014"}</Row>
      <Row name="In the market" className="shorter:hidden">{usd(inMarket)}</Row>
      {leverage}
    </>
  );
}

/** What stops the agent: its own brake, and the time it may be silent. */
function Guards({ account }: { readonly account: Account }) {
  const { state } = useOwner().view;
  const now = useNow(200);
  const { brakeSetAt, silenceAllowed, status, row } = account;
  const left = Math.ceil(fuseSeconds(account, state?.clockSpeed ?? 1, now));
  const silent = !row.agentRunning || !row.heartbeat.sending;
  const checkIn =
    status === "closed" ? "closed"
      : row.unwindable ? "overdue"
        // The status panel counts this down in the reader's own seconds. Two clocks for one thing would be one too many.
        : silent ? "silent"
          : <>{left}s left <span className="text-muted-foreground max-lg:hidden">/ {silenceAllowed}s</span></>;
  return (
    <Rows className="border-t border-hair px-5 pt-2 pb-3 max-lg:flex-row max-lg:justify-between max-lg:gap-3 max-lg:px-3.5 max-lg:py-1 max-lg:text-xs max-lg:whitespace-nowrap max-[370px]:text-2xs max-lg:[&_svg]:hidden short:py-1 shorter:py-0.5">
      <Row name={<><GaugeIcon aria-hidden="true" /> <span className="max-lg:hidden">Agent brake</span><span className="lg:hidden">Brake</span></>} className="max-lg:gap-1.5">
        <span className="text-brake">{shortUsd(brakeSetAt)}</span> <span className="text-muted-foreground"><span className="max-lg:hidden">· </span>may overshoot</span>
      </Row>
      <Row name={<><ClockIcon aria-hidden="true" /> Check-in</>} className="max-lg:gap-1.5">{checkIn}</Row>
    </Rows>
  );
}
