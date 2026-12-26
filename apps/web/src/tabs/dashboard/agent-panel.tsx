import type { Status } from "@/app/account";
import { nameOf } from "@/app/account-words";
import { thoughtOf } from "@/app/agent-numbers";
import { useOwner } from "@/app/context";
import { cannotPractise, whyNotInPractice } from "@/app/strategy-words";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { useWhyNot } from "@/terminal/bottom-bar";
import { MONEY_KEYS, type KeyBinding } from "@/terminal/keys";
import { Panel, PanelBody } from "@/terminal/panel";
import { useTerminal } from "@/terminal/terminal-context";

const STATES: Readonly<Record<Status, { readonly text: string; readonly tone: string }>> = {
  trading: { text: "trading", tone: "text-gain" },
  "closing-only": { text: "closing only", tone: "text-brake" },
  stopped: { text: "stopped", tone: "text-muted-foreground" },
  locked: { text: "locked", tone: "text-brake" },
  paused: { text: "paused", tone: "text-brake" },
  quiet: { text: "not checking in", tone: "text-brake" },
  expired: { text: "time is up", tone: "text-brake" },
  error: { text: "stopped with an error", tone: "text-brake" },
  ended: { text: "closing", tone: "text-brake" },
  closed: { text: "closed", tone: "text-muted-foreground" },
};

/** The numbers behind its last decision, and the decision in plain words. */
export function AgentPanel() {
  const { view, live } = useOwner();
  const { accounts: { current }, latest, options } = view;
  const state = current && STATES[current.status];
  const working = current?.row.agentRunning ?? false;
  const thought = current && latest && working ? thoughtOf(latest, current.row.strategyKind, current.row.position?.side ?? null) : null;
  const idle = current && !live && cannotPractise(current.row.strategyKind);
  return (
    <Panel
      area="agent"
      title="Agent"
      note={
        current && state ? (
          <>
            <span className={state.tone}>
              <span aria-hidden="true">●</span> {state.text}
            </span>
            <span className="truncate">{nameOf(current, options)}</span>
          </>
        ) : view.offline ? "offline" : "starting"
      }
    >
      <PanelBody className="flex scroll-thin flex-col gap-2.5 overflow-y-auto">
        {thought ? (
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-0.5">
            {thought.numbers.map(({ name, value, note }) => (
              <Line key={name} name={name}>
                {value} {note && <span className="text-muted-foreground">{note}</span>}
              </Line>
            ))}
            <Line name="decision">
              <b className="font-bold">{thought.word}</b> <span className="text-muted-foreground">{thought.why}</span>
            </Line>
          </dl>
        ) : (
          <p className="text-muted-foreground">
            {!current ? (view.offline ? "The agent isn\u2019t answering." : "The agent is starting in this page.")
              : working ? "Reading its first price."
                : current.status === "closed" ? "This one is closed. It decides nothing any more."
                  : "It is not running, so it decides nothing."}
          </p>
        )}
        <Separator data-spare={idle ? undefined : ""} className="bg-hair" />
        <p data-spare={idle ? undefined : ""} className="text-pretty text-muted-foreground">
          {idle
            ? `It can\u2019t trade in practice. ${whyNotInPractice(current.row.strategyKind)}`
            : "Rules decide every trade. It can lose money. It can\u2019t raise its own limit or move your money out."}
        </p>
        <MoneyButtons />
      </PanelBody>
    </Panel>
  );
}

function Line({ name, children }: { readonly name: string; readonly children: React.ReactNode }) {
  return (
    <>
      <dt className="text-faint">{name}</dt>
      <dd className="truncate">{children}</dd>
    </>
  );
}

/** A phone has no bar along the bottom to hold these. */
function MoneyButtons() {
  return (
    <div className="grid grid-cols-2 gap-2 md:hidden">
      {MONEY_KEYS.map((binding) => <MoneyButton key={binding.key} binding={binding} />)}
    </div>
  );
}

function MoneyButton({ binding: { name, command } }: { readonly binding: KeyBinding }) {
  const { show } = useTerminal();
  const window = command.kind === "window" ? command.window : "keys";
  const why = useWhyNot(window);
  return (
    <Button variant="outline" size="xl" disabled={why !== null} onClick={() => show(window)}>
      {name}
    </Button>
  );
}
