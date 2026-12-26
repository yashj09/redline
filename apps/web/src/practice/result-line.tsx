import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { signedUsd } from "@/stage/money";
import type { History } from "./history";
import { resultScale } from "./result-scale";

const HEIGHT = 260;
const RIGHT_ROOM = 48;
const SLIDE = "motion-safe:transition-[transform,clip-path] motion-safe:duration-500 motion-safe:ease-linear";

function resultAt({ samples }: History, at: number): number {
  return (samples.find((sample) => sample.at >= at) ?? samples.at(-1))?.result ?? 0;
}

/** Buys are marked above the line and sales below it, so a quick round trip stays readable. */
function TradeMark({ sold, left, top }: { readonly sold: boolean; readonly left: number; readonly top: number }) {
  return (
    <span
      className={cn(
        "absolute flex -translate-x-1/2 items-center text-sm font-[650]",
        sold ? "flex-col-reverse pt-2" : "-translate-y-full flex-col pb-2",
      )}
      style={{ left, top }}
    >
      {sold ? "Sold" : "Bought"}
      <i className="h-4 w-0.5 bg-foreground" />
    </span>
  );
}

function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const node = ref.current!;
    const observer = new ResizeObserver(() => setWidth(node.clientWidth));
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return { ref, width };
}

/** The Agent's own result over time, against its own brake. */
export function ResultLine({ history }: { readonly history: History }) {
  const { ref, width } = useWidth();
  const { x, y, scrolled, headX } = resultScale(history, Math.max(1, width - RIGHT_ROOM), HEIGHT);
  const points = history.samples.map(({ at, result }) => `${x(at)},${y(result)}`).join(" ");
  const result = history.samples.at(-1)?.result ?? 0;
  const trades = history.acts.filter((act) => act.trade);
  const slide = { transform: `translateX(${-scrolled}px)` };

  return (
    <div ref={ref} className="relative -mx-gutter overflow-clip" style={{ height: HEIGHT + 52 }}>
      <div className="absolute inset-x-0 h-px bg-border" style={{ top: y(0) }} />
      <span className="absolute right-gutter pt-1 text-sm text-muted-foreground" style={{ top: y(0) }}>
        $0.00
      </span>

      <div className="rule-brake absolute inset-x-0 h-1.5 -translate-y-1/2" style={{ top: y(history.brakeAt) }} />

      {history.samples.length > 0 && (
        <>
          <svg
            aria-hidden="true"
            width={width}
            height={HEIGHT}
            className={cn("absolute inset-0 overflow-visible", SLIDE)}
            style={{ clipPath: `inset(-20px ${Math.max(0, width - headX)}px -20px 0)` }}
          >
            <polyline
              points={points}
              fill="none"
              stroke="currentColor"
              strokeWidth={5}
              strokeLinejoin="round"
              className={SLIDE}
              style={slide}
            />
          </svg>
          <div className={cn("absolute inset-0", SLIDE)} style={slide}>
            {trades.map((trade) => (
              <TradeMark
                key={trade.id}
                sold={trade.trade === "sold"}
                left={Math.max(x(trade.at), 40)}
                top={y(resultAt(history, trade.at))}
              />
            ))}
            {history.checkIns.map((at) => (
              <i
                key={at}
                className="absolute h-3.5 w-1 -translate-x-1/2 bg-foreground"
                style={{ left: x(at), top: HEIGHT + 4 }}
              />
            ))}
          </div>
          <i
            className={cn("absolute top-0 left-0 size-3.5 rounded-full bg-foreground", SLIDE)}
            style={{ transform: `translate(${headX - 7}px, ${y(result) - 7}px)` }}
          />
        </>
      )}
      <p
        className="absolute right-gutter -translate-y-full bg-background pb-2 text-right text-sm font-[620] text-brake max-sm:w-1/2 sm:pl-3 sm:text-base"
        style={{ top: y(history.brakeAt) - 6 }}
      >
        The agent brakes here, at <span className="whitespace-nowrap">{signedUsd(history.brakeAt)}</span>. Fast markets can overshoot.
      </p>
      <div className="absolute inset-x-0 h-px bg-foreground" style={{ top: HEIGHT + 18 }} />
      <span className="absolute left-gutter text-sm text-muted-foreground" style={{ top: HEIGHT + 24 }}>
        Each mark is a check-in with the contract.
      </span>
    </div>
  );
}
