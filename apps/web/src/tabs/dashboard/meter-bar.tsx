import type { Ask } from "@/app/ask";
import { shortUsd, usd } from "@/lib/money";
import { cn } from "@/lib/utils";
import { CELLS, meterOf, WALL, type Cell } from "./meter";

const FILLS: Readonly<Record<Cell, string>> = {
  held: "bg-title",
  room: "bg-trough",
  beyond: "border-b border-hair",
  asked: "bg-title/45",
  stopped: "cell-runs bg-title",
  refused: "cell-runs hatch",
  over: "bg-brake",
};
const RUN_MS = 13;

/** Money as blocks against the wall. */
export function Meter({ limit, held, ask }: { readonly limit: number; readonly held: number; readonly ask: Ask }) {
  const { cells, marks } = meterOf(limit, held, ask);
  const start = cells.indexOf("stopped");
  // The blocks run into the wall one by one, and what is behind it appears all at once.
  const delay = (cell: Cell, i: number) => (cell === "stopped" ? i - start : cell === "refused" ? WALL - Math.max(0, start) : 0) * RUN_MS;
  const spoken = `${usd(held)} in the market, against a limit of ${usd(limit)}.`;
  return (
    <>
      <div data-slot="meter" role="img" aria-label={spoken} className="mt-3 mb-1 flex h-7.5 gap-0.5">
        {cells.map((cell, i) => (
          <span key={i} className="contents">
            {i === WALL && <i className="mx-0.75 -my-1.75 w-1.25 shrink-0 bg-line" />}
            <i
              key={`${cell}-${ask.kind === "answered" ? ask.id : 0}`}
              className={cn("flex-1", FILLS[cell])}
              style={{ animationDelay: `${delay(cell, i)}ms` }}
            />
          </span>
        ))}
      </div>
      <div aria-hidden="true" className="relative h-4.5 text-xs text-faint">
        {marks.map(({ at, dollars }, i) => (
          <span
            key={at}
            className={cn("absolute", i > 0 && i < marks.length - 1 && "-translate-x-1/2", dollars === limit && "text-line")}
            style={i === marks.length - 1 ? { right: 0 } : { left: `${at * 100 + (dollars === limit ? CELLS / 60 : 0)}%` }}
          >
            {shortUsd(dollars)}
          </span>
        ))}
      </div>
    </>
  );
}
