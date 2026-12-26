import { useOwner } from "@/app/context";
import { signedBps, signedPercent, signedUsd, usd } from "@/lib/money";
import { cn } from "@/lib/utils";
import { price18ToNumber } from "@/lib/units";
import { useTerminal } from "./terminal-context";

interface ItemProps extends React.ComponentProps<"span"> {
  readonly name: React.ReactNode;
}

function Item({ name, className, children, ...props }: ItemProps) {
  return (
    <span className={cn("flex items-baseline gap-2 border-r pr-3 text-muted-foreground last:border-r-0 min-[1400px]:pr-4.5", className)} {...props}>
      {name}
      <b className="font-semibold text-foreground">{children}</b>
    </span>
  );
}

/** What the agent trades and what it has, on one line. A number the page does not have is a dash. */
export function Ticker() {
  const { view } = useOwner();
  const { candles, market: { spot, ledger } } = useTerminal();
  const { state, log, accounts: { current } } = view;
  const feed = state?.feed ?? null;
  const price = feed ? price18ToNumber(feed.price) : (candles.at(-1)?.close ?? null);
  const first = candles[0];
  const change = first && price !== null ? price / first.open - 1 : null;
  const minutes = first ? Math.round(((candles.at(-1)?.at ?? first.at) - first.at) / 60) : 0;
  const result = current?.result ?? null;
  // Letting it trade again starts its result from zero, and the loss before that must not look forgotten.
  const restarted = current?.status === "trading" && log.acts.some(({ intentKind, intentTo }) => intentKind === "set-mode" && intentTo === "Stopped");
  return (
    <div className="flex items-baseline gap-3 overflow-hidden border bg-card px-3.5 py-2 whitespace-nowrap md:pt-2.75 max-md:mx-3 max-md:flex-wrap max-md:gap-y-1 md:mx-3.5 md:h-10.5 min-[1400px]:gap-4.5">
      <span className="flex items-baseline gap-2.5 md:border-r md:pr-3 min-[1400px]:pr-4.5">
        <b className="font-bold text-foreground">XLM-PERP</b>
        <b className="text-lg leading-none font-bold">{price === null ? "—" : `$${price.toFixed(5)}`}</b>
        {change !== null && (
          <span className={change > 0 ? "font-semibold text-gain" : "font-semibold text-muted-foreground"}>
            {signedPercent(change)} <span className="font-normal text-faint">{minutes < 60 ? `${Math.max(1, minutes)}m` : `${Math.round(minutes / 60)}h`}</span>
          </span>
        )}
      </span>
      <Item name="SDEX spot" className="max-xl:hidden" title="The middle of the real XLM/USDC order book on Stellar">
        {spot === null ? "—" : `$${spot.toFixed(5)}`}
      </Item>
      <Item name="Gap" className="max-xl:hidden" title="How far the agent’s price is from the real one">
        {spot === null || price === null ? "—" : signedBps((price / spot - 1) * 10_000)}
      </Item>
      <Item name="Equity" className="max-md:border-r-0 max-md:pr-0">{current ? usd(current.worth) : "—"}</Item>
      <Item name={restarted ? "Result since restart" : "Result"} className="max-md:border-r-0 max-md:pr-0">
        <span className={result !== null && result > 0 ? "text-gain" : undefined}>{result === null ? "—" : signedUsd(result)}</span>
      </Item>
      <Item name="Stellar testnet ledger" className="max-md:hidden">{ledger ?? "—"}</Item>
      <Item name={<span className="max-[399px]:hidden">Price</span>} className="max-md:border-r-0 max-md:pr-0">
        {feed ? <span className={feed.source === "scenario" ? "text-brake" : "text-gain"}>{feed.source === "scenario" ? "SCRIPTED" : "LIVE"}</span> : "—"}
      </Item>
    </div>
  );
}
