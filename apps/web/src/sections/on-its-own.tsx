import type { History } from "@/practice/history";
import { ResultLine } from "@/practice/result-line";
import { signedUsd } from "@/stage/money";
import { Section } from "./section";

const LATEST = 4;

function agentTime(seconds: number): string {
  const whole = Math.max(0, Math.round(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

/** What the Agent does when nobody touches it. */
export function OnItsOwn({ history }: { readonly history: History }) {
  const result = history.samples.at(-1)?.result ?? 0;
  const latest = history.acts.slice(-LATEST).reverse();

  return (
    <Section title="It trades on its own." className="pt-[clamp(3rem,6vw,6rem)]">
      <div className="mt-6 flex flex-wrap items-end justify-between gap-x-12 gap-y-4">
        <p className="max-w-[31rem] text-lede text-pretty">
          Nobody presses buy here. The agent reads the price, decides, and stays inside your line.
        </p>
        <p className="flex items-baseline gap-3 text-lede">
          The agent’s result
          <b className="text-title tabular-nums">{signedUsd(result)}</b>
        </p>
      </div>
      <div className="mt-8">
        <ResultLine history={history} />
      </div>
      <p className="mt-10 mb-3 text-sm text-muted-foreground">
        Times are the agent’s own clock, in minutes and seconds. Every decision, including doing nothing, is in{" "}
        <a className="link" href="#details">
          Details
        </a>
        .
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
    </Section>
  );
}
