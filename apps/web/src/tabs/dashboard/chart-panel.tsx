import { useMemo } from "react";
import { useOwner } from "@/app/context";
import { clockTime } from "@/lib/time";
import { Chart } from "@/market/chart";
import type { ChartData, Mark } from "@/market/chart-layout";
import { usd } from "@/lib/money";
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
      title="XLM-PERP"
      className="max-md:h-80"
      note={
        <>
          <span className="mr-1">1 min</span>
          {real && <span className="max-sm:hidden">real SDEX prices</span>}
          {script && (
            <span className="text-brake">
              <span aria-hidden="true" className="mr-2 text-faint max-sm:hidden">│</span>
              scripted from {clockTime(script.at)}
            </span>
          )}
        </>
      }
    >
      <div className="relative flex min-h-0 flex-1">
        <Chart candles={candles} marks={marks} entry={entry} label={label} />
        {pastStatus === "failed" && past.length === 0 && (
          <p role="status" className="absolute top-3 left-3.5 max-w-[calc(100%-6.5rem)] text-muted-foreground">
            Horizon isn’t answering, so there are no past prices. This starts at the agent’s first one.
          </p>
        )}
        {candles.length === 0 && pastStatus === "loading" && (
          <p role="status" className="absolute top-3 left-3.5 text-muted-foreground">Reading real XLM trades from Stellar</p>
        )}
        {current && position && current.inMarket > 0 && <span className="sr-only">{usd(current.inMarket)} is in the market.</span>}
      </div>
    </Panel>
  );
}
