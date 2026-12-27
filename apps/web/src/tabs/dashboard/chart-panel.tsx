import { useMemo } from "react";
import { useOwner } from "@/app/context";
import { clockTime } from "@/lib/time";
import { Chart } from "@/market/chart";
import type { ChartData, Mark } from "@/market/chart-layout";
import { signedBps, signedPercent, usd, xlmPrice } from "@/lib/money";
import { price18ToNumber, tokenAmountToNumber } from "@/lib/units";
import type { DecisionView } from "@/lib/wire";
import { Panel } from "@/terminal/panel";
import { useTerminal } from "@/terminal/terminal-context";

const markOf = ({ at, intentKind, fill }: DecisionView): Mark | null =>
  fill && (intentKind === "open" || intentKind === "reduce")
    ? { at, side: (fill.side === "long") === (intentKind === "open") ? "buy" : "sell", opens: intentKind === "open", amount: tokenAmountToNumber(fill.notional) }
    : null;

/** Real trades from the public network, then the agent's own prices, with its trades on them. */
export function ChartPanel() {
  const { view } = useOwner();
  const { candles, market: { pastStatus, past } } = useTerminal();
  const { log: { acts }, accounts: { current } } = view;
  const position = current?.row.position ?? null;

  const marks = useMemo(() => acts.flatMap((act) => markOf(act) ?? []), [acts]);
  const entry = useMemo((): ChartData["entry"] => {
    if (!position) return null;
    const opened = acts.findLast(({ intentKind, fill }) => intentKind === "open" && fill);
    return { at: opened?.at ?? 0, price: price18ToNumber(position.entryPrice) };
  }, [acts, position?.entryPrice, position?.side]);

  const last = candles.at(-1);
  const script = candles.find(({ scripted }) => scripted);
  const real = candles.some(({ scripted }) => !scripted);
  const label = last
    ? `Price of XLM, one-minute candles. Now $${last.close.toFixed(5)}.${entry ? ` The agent bought at $${entry.price.toFixed(5)}.` : ""} ${marks.length} trades marked.`
    : "Price of XLM. No prices yet.";
  return (
    <Panel
      area="chart"
      title={<Quote />}
      note={
        <>
          <span className="max-lg:hidden">1 min</span>
          {real && <span className="max-xl:hidden">· real prices</span>}
          {script && <span className="text-brake">Scripted from {clockTime(script.at)}</span>}
        </>
      }
    >
      <div className="relative flex min-h-0 flex-1">
        <Chart candles={candles} marks={marks} entry={entry} label={label} />
        {pastStatus === "failed" && past.length === 0 && (
          <p role="status" className="absolute top-3 left-5 max-w-[calc(100%-6.5rem)] text-muted-foreground">
            Horizon isn’t answering, so there are no past prices. This starts at the agent’s first one.
          </p>
        )}
        {candles.length === 0 && pastStatus === "loading" && (
          <p role="status" className="absolute top-3 left-5 text-muted-foreground">Reading real XLM trades from Stellar</p>
        )}
        {current && position && current.inMarket > 0 && <span className="sr-only">{usd(current.inMarket)} is in the market.</span>}
      </div>
      <Market />
    </Panel>
  );
}

/** What the agent sees, or the last real trade while there is no agent. */
function usePrice(): number | null {
  const { state } = useOwner().view;
  const { candles } = useTerminal();
  return state?.feed ? price18ToNumber(state.feed.price) : (candles.at(-1)?.close ?? null);
}

function Quote() {
  const { candles } = useTerminal();
  const price = usePrice();
  const [first, last] = [candles[0], candles.at(-1)];
  const change = first && price !== null ? price / first.open - 1 : null;
  const minutes = first && last ? Math.round((last.at - first.at) / 60) : 0;
  return (
    <>
      XLM-PERP
      <span className="text-[1.0625rem] max-lg:text-base">{price === null ? "\u2014" : xlmPrice(price)}</span>
      {change !== null && (
        <span className="text-xs font-normal tracking-normal text-muted-foreground max-sm:hidden">
          {signedPercent(change)} · {minutes < 60 ? `${Math.max(1, minutes)}m` : `${Math.round(minutes / 60)}h`}
        </span>
      )}
    </>
  );
}

/** The real market beside the agent's own price. A number the page does not have is a dash. */
function Market() {
  const { market: { spot, ledger } } = useTerminal();
  const price = usePrice();
  return (
    <dl className="flex h-9.5 shrink-0 items-center gap-6 overflow-hidden border-t border-hair px-5 text-xs whitespace-nowrap text-muted-foreground max-lg:h-8 max-lg:justify-between max-lg:px-3.5 short:h-8 [&_dd]:font-medium [&_dd]:text-soft [&>div]:flex [&>div]:gap-1.5">
      <div title="The middle of the real XLM/USDC order book on Stellar"><dt>SDEX spot</dt><dd>{spot === null ? "\u2014" : xlmPrice(spot)}</dd></div>
      <div title="How far the agent’s price is from the real one"><dt>Gap</dt><dd>{spot === null || price === null ? "\u2014" : signedBps((price / spot - 1) * 10_000)}</dd></div>
      <div className="ml-auto max-lg:hidden!"><dt>Stellar testnet · Ledger</dt><dd>{ledger ?? "\u2014"}</dd></div>
    </dl>
  );
}
