import { isEmpty } from "@/app/account-words";
import type { Account } from "@/app/account";
import { useOwner } from "@/app/context";
import { ago } from "@/lib/time";
import { madeWords, tradesOf } from "@/app/history";
import { go } from "@/app/route";
import { LEAST_TO_TRADE } from "@/app/rules";
import { wordsFor } from "@/app/strategy-words";
import { Button } from "@/components/ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { Table, TableBody, TableCell, TableRow } from "@/components/ui/table";
import { signedUsd, usd, xlmPrice } from "@/lib/money";
import { contractExplorerUrl, price18ToNumber, tokenAmountToNumber } from "@/lib/units";
import type { PositionRow } from "@/lib/wire";
import { ExplorerLink } from "@/terminal/links";
import { Panel, PanelBody } from "@/terminal/panel";

/** The open trade, or what the agent is waiting for. */
export function PositionPanel() {
  const { view } = useOwner();
  const { current } = view.accounts;
  const position = current?.row.position ?? null;
  return (
    <Panel area="position" title={position ? "Open position" : "Position"} note={position ? "1 open" : "none open"}>
      {current && position ? <OpenTrade account={current} position={position} /> : <Flat account={current} />}
    </Panel>
  );
}

function OpenTrade({ account, position }: { readonly account: Account; readonly position: PositionRow }) {
  const { view, live } = useOwner();
  const { side, notional, margin, entryPrice, unrealizedPnl } = position;
  const [size, behind, entry] = [tokenAmountToNumber(notional), tokenAmountToNumber(margin), price18ToNumber(entryPrice)];
  const now = view.state?.feed ? price18ToNumber(view.state.feed.price) : null;
  const made = tokenAmountToNumber(unrealizedPnl);
  const rows: readonly (readonly [string, React.ReactNode])[] = [
    ["Side", <><b className={side === "long" ? "font-bold text-gain" : "font-bold text-fall"}>{side.toUpperCase()}</b> XLM-PERP</>],
    ["Size", <>{usd(size)} <span className="text-muted-foreground">· {(size / entry).toFixed(1)} XLM</span></>],
    ["Margin", <>{usd(behind)} <span className="text-muted-foreground">· {(size / behind).toFixed(1)}x</span></>],
    ["Entry → now", <>{xlmPrice(entry)}{now !== null && ` → ${xlmPrice(now)}`}</>],
    ["Unrealised", <b className={made > 0.004 ? "font-bold text-gain" : "font-bold"}>{signedUsd(made)}</b>],
    ["Held by", live
      ? <ExplorerLink href={contractExplorerUrl(account.id)}>the Mandate contract</ExplorerLink>
      : <Button variant="link" size="inline" className="font-normal" onClick={() => go("contract")}>a practice contract</Button>],
  ];
  return (
    <div className="flex min-h-0 flex-1 scroll-thin flex-col justify-center overflow-y-auto py-1">
      <Table>
        <TableBody>
          {rows.map(([name, value]) => (
            <TableRow key={name} className="border-0">
              <TableCell className="py-0.75 text-muted-foreground">{name}</TableCell>
              <TableCell className="py-0.75 text-right">{value}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

function flatWords(account: Account | null, priced: boolean, offline: boolean): { readonly title: string; readonly text: string } {
  if (!account && offline) return { title: "No agent to show.", text: "The agent isn\u2019t answering." };
  if (!account) return { title: "No agent yet.", text: "Pick a strategy and a limit, and start one." };
  const { status, worth, row } = account;
  if (status === "closed") return { title: "Nothing left in it.", text: "What was in the account went back to your wallet." };
  if (isEmpty(account)) return { title: "No money in it yet.", text: "It can\u2019t trade until you add some." };
  if (status === "stopped" || status === "locked") return { title: "Nothing in the market.", text: `${usd(worth)} is in the account. It can\u2019t buy until you start it again.` };
  if (status !== "trading") return { title: "Nothing in the market.", text: `${usd(worth)} is in the account.` };
  if (!priced) return { title: "No XLM price right now.", text: "It can\u2019t trade without one. It keeps asking, and starts by itself." };
  if (worth < LEAST_TO_TRADE) return { title: "Too little to trade with.", text: `It needs about ${usd(LEAST_TO_TRADE)} for one trade, and has ${usd(worth)}.` };
  return { title: "Waiting for its next trade.", text: wordsFor(row.strategyKind).waits };
}

function Flat({ account }: { readonly account: Account | null }) {
  const { view } = useOwner();
  const { state, log } = view;
  const { title, text } = flatWords(account, view.state?.feed !== null, view.offline !== null);
  const last = tradesOf(log.acts).findLast(({ exit }) => exit !== null);
  return (
    <PanelBody className="flex">
      <Empty>
        <EmptyHeader>
          <EmptyTitle>{title}</EmptyTitle>
          <EmptyDescription>{text}</EmptyDescription>
        </EmptyHeader>
        {last?.made !== undefined && last.made !== null && last.exit !== null && state && (
          <p className="text-muted-foreground">
            Last trade: {madeWords(last.made)} Out at {xlmPrice(last.exit)}, {ago(last.to!, state.now, state.clockSpeed)}.
          </p>
        )}
        {!account && view.state && (
          <EmptyContent>
            <Button onClick={() => go("strategy")}>Set one up</Button>
          </EmptyContent>
        )}
      </Empty>
    </PanelBody>
  );
}
