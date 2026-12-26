import { Button } from "@/components/ui/button";
import type { History } from "@/practice/history";
import { ResultLine } from "@/practice/result-line";
import { signedUsd } from "@/stage/money";
import { Section } from "./section";

const LATEST = 4;

function agentTime(seconds: number): string {
  const whole = Math.max(0, Math.round(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

interface OnItsOwnProps {
  readonly history: History;
  readonly onNearApp: () => void;
}

/** What the Agent does when nobody touches it. */
export function OnItsOwn({ history, onNearApp }: OnItsOwnProps) {
  const result = history.samples.at(-1)?.result ?? 0;
  const latest = history.acts.slice(-LATEST).reverse();

  return (
    <Section title="It trades on its own." className="pt-[clamp(3rem,6vw,6rem)]">
      <div className="mt-6 flex flex-wrap items-end justify-between gap-x-12 gap-y-4">
        <p className="max-w-[31rem] text-lede text-pretty">
          Nobody presses buy here. The agent reads the price, decides, and stays inside your line. Each trade is a leveraged
          perpetual: $10 of XLM with $3 behind it.
        </p>
        <p className="flex items-baseline gap-3 text-lede">
          The agent’s result{history.restarted && " since you restarted it"}
          <b className="shrink-0 text-title tabular-nums">{signedUsd(result)}</b>
        </p>
      </div>
      <div className="mt-8">
        <ResultLine history={history} />
      </div>
      <p className="mt-10 mb-3 text-sm text-muted-foreground">
        Times are the agent’s own clock, in minutes and seconds.
      </p>
      <h3 className="sr-only">The last things the agent did</h3>
      <ol className="min-h-52 border-t-8 border-foreground">
        {latest.map((act) => (
          <li
            key={act.id}
            className="grid gap-x-6 gap-y-1 border-b py-4 sm:grid-cols-[4rem_minmax(0,1fr)_minmax(0,20rem)] sm:items-baseline"
          >
            <time className="text-sm text-muted-foreground tabular-nums">{agentTime(act.at - history.openedAt)}</time>
            <span className="text-heading">{act.did}</span>
            <span className="text-muted-foreground">{act.why}</span>
          </li>
        ))}
        {latest.length === 0 && <li className="py-4 text-muted-foreground">Nothing yet. It is reading the price.</li>}
      </ol>
      <div className="mt-8 flex flex-wrap items-center gap-x-8 gap-y-3" onPointerEnter={onNearApp}>
        <Button size="go" nativeButton={false} render={<a href="#home" />}>
          Open your agent
        </Button>
        <p className="max-w-[31rem] text-lede text-pretty">Move its line, stop it, or take the money out.</p>
      </div>
    </Section>
  );
}
