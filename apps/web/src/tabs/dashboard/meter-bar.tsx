import { cn } from "@/lib/utils";
import { CELLS, type Cell } from "./meter";

const FILLS: Readonly<Record<Cell, string>> = {
  held: "bg-held",
  room: "bg-trough",
  beyond: "hatch-beyond",
  asked: "bg-held/45",
  refused: "cell-runs hatch-line",
  over: "bg-brake",
  lost: "bg-brake/80",
  overshot: "hatch-brake",
  left: "bg-held",
};
const RUN_MS = 9;

interface MeterBarProps {
  readonly cells: readonly Cell[];
  /** Said to screen readers. */
  readonly label: string;
  /** What it must not go past. */
  readonly mark?: { readonly at: number; readonly tone: "line" | "brake" };
  /** Below the bar. A share of the width, and the words there. */
  readonly ticks: readonly { readonly at: number; readonly text: string }[];
  /** Another answer shows its cells anew. */
  readonly run?: number;
}

/** An amount as blocks, against the mark it must not pass. */
export function MeterBar({ cells, label, mark, ticks, run = 0 }: MeterBarProps) {
  const first = cells.indexOf("refused");
  return (
    <div role="img" aria-label={label}>
      <div data-slot="meter" className="relative flex h-7.5 gap-0.5 max-lg:h-5.5 short:h-6">
        {cells.map((cell, i) => (
          <i
            key={`${i}-${cell === "refused" ? run : ""}`}
            className={cn("min-w-0 flex-1", FILLS[cell])}
            style={cell === "refused" ? { animationDelay: `${(i - first) * RUN_MS}ms` } : undefined}
          />
        ))}
        {mark && (
          <i className={cn("absolute -top-1.5 -bottom-1.5 w-0.75 -translate-x-1/2", mark.tone === "line" ? "bg-line text-line" : "bg-brake text-brake")} style={{ left: `calc(${(mark.at / CELLS) * 100}% - 1px)` }}>
            <i className="absolute -top-0.75 left-1/2 -translate-x-1/2 border-x-[5.5px] border-t-[6px] border-x-transparent border-t-current" />
          </i>
        )}
      </div>
      <div aria-hidden="true" className="relative mt-2 h-4.5 text-xs text-muted-foreground max-lg:mt-1.5 max-lg:h-4 max-lg:text-2xs">
        {ticks.map(({ at, text }) => {
          const marked = mark !== undefined && Math.abs(at - mark.at / CELLS) < 0.001;
          return (
            <span
              key={at}
              className={cn("absolute", at > 0 && at < 1 && "-translate-x-1/2", marked && (mark.tone === "line" ? "font-bold text-line" : "font-bold text-brake"))}
              style={at >= 1 ? { right: 0 } : { left: `${at * 100}%` }}
            >
              {text}
            </span>
          );
        })}
      </div>
    </div>
  );
}
