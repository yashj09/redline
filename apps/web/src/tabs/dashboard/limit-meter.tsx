import type { Ask } from "@/app/ask";
import { shortUsd, usd } from "@/lib/money";
import { MeterBar } from "./meter-bar";
import { meterOf } from "./meter";

/** Money in the market against the limit. */
export function LimitMeter({ limit, held, ask }: { readonly limit: number; readonly held: number; readonly ask: Ask }) {
  const { cells, wall, marks } = meterOf(limit, held, ask);
  const refused = ask.kind === "answered" && ask.answer.kind === "refused";
  return (
    <MeterBar
      cells={cells}
      mark={{ at: wall, tone: "line" }}
      ticks={marks.map(({ at, dollars }) => ({ at, text: shortUsd(dollars) }))}
      label={`${usd(held)} in the market, against a limit of ${usd(limit)}.${refused ? ` ${usd(ask.amount)} was refused.` : ""}`}
      run={ask.kind === "answered" ? ask.id : 0}
    />
  );
}
