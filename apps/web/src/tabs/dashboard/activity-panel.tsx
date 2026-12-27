import { useMemo } from "react";
import { ArrowRightIcon, ChevronRightIcon } from "lucide-react";
import { useOwner } from "@/app/context";
import { askLine, TAG_NAMES, type LogLine } from "@/app/log-lines";
import { go } from "@/app/route";
import { Button } from "@/components/ui/button";
import { clockTime } from "@/lib/time";
import { cn } from "@/lib/utils";
import { LINE_TONES } from "@/terminal/line-tones";
import { Panel } from "@/terminal/panel";
import { useTerminal } from "@/terminal/terminal-context";

const SHOWN = 4;

const sentence = (text: string): string => `${text.charAt(0).toUpperCase()}${text.slice(1)}${/[.!?]$/.test(text) ? "" : "."}`;

/** The last few things that happened. Each opens its line in the Journal, which has them all. */
export function ActivityPanel() {
  const { view: { lines, asked, state } } = useOwner();
  const { showLine } = useTerminal();
  const newest = useMemo(
    () => [...lines.filter(({ thought }) => !thought), ...asked.map(askLine)].sort((a, b) => a.at - b.at).slice(-SHOWN).reverse(),
    [lines, asked],
  );
  return (
    <Panel
      area="activity"
      className="max-lg:hidden"
      title={<>Recent activity <span className="ml-1 text-xs font-normal tracking-normal text-muted-foreground">{state && state.clockSpeed > 1 ? "agent clock, " : ""}newest first</span></>}
      note={
        <Button variant="link" size="inline" onClick={() => go("journal")}>
          Journal
          <ArrowRightIcon data-icon="inline-end" />
        </Button>
      }
    >
      <ol className="grid h-36.5 auto-rows-fr px-5 py-1 short:h-28 shorter:h-14.5">
        {newest.length === 0 && <li className="self-center text-muted-foreground">Nothing has happened yet.</li>}
        {newest.map((line, i) => <Event key={line.id} line={line} first={i === 0} onOpen={() => showLine(line.id)} className={cn(i === SHOWN - 1 && "border-b-0", i >= 2 && "shorter:hidden")} />)}
      </ol>
    </Panel>
  );
}

interface EventProps {
  readonly line: LogLine;
  readonly first: boolean;
  readonly className?: string;
  readonly onOpen: () => void;
}

function Event({ line: { at, tag, text, times, refused }, first, className, onOpen }: EventProps) {
  return (
    <li className={cn("contents", className?.includes("hidden") && "shorter:hidden")}>
      <Button variant="row" size="row" className={cn("h-full", first && "text-foreground", className)} onClick={onOpen}>
        <span className="grid min-w-0 flex-1 grid-cols-[5.5rem_5rem_minmax(0,1fr)] items-center gap-2">
          <time className="text-xs text-muted-foreground">{clockTime(at, true)}</time>
          <span className={cn("text-xs font-semibold", refused ? "text-line" : LINE_TONES[tag])}>{refused ? "Refused" : TAG_NAMES[tag]}</span>
          <span className="truncate">{sentence(text)}{times !== undefined && <span className="text-muted-foreground"> ×{times}</span>}</span>
        </span>
        <ChevronRightIcon aria-hidden="true" className="text-muted-foreground" />
      </Button>
    </li>
  );
}
