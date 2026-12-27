import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowDownIcon } from "lucide-react";
import { useOwner } from "@/app/context";
import { clockTime } from "@/lib/time";
import { askLine, type LogLine, type Tag } from "@/app/log-lines";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { Panel } from "@/terminal/panel";

const TONES: Readonly<Record<Tag, string>> = {
  AGENT: "text-title",
  TRADE: "text-gain",
  CHAIN: "text-foreground",
  BRAKE: "text-brake",
  PRICE: "text-brake",
  BEAT: "text-muted-foreground",
  YOU: "text-primary",
  OTHER: "text-muted-foreground",
};

/** Close enough to the end to mean "keep following it". */
const NEAR_END = 24;

/** Everything that really happened, one line each. It follows the end until someone scrolls up. */
export function LogPanel() {
  const { view } = useOwner();
  const { lines, asked } = view;
  const all = useMemo(() => [...lines, ...asked.map(askLine)].sort((a, b) => a.at - b.at), [lines, asked]);
  const box = useRef<HTMLDivElement>(null);
  const [following, setFollowing] = useState(true);

  useLayoutEffect(() => {
    if (following && box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [all, following]);

  return (
    <Panel area="log" title="Log" note={following ? "newest last" : "paused while you read"} className="max-md:h-72">
      <div className="relative min-h-0 flex-1">
        <div
          ref={box}
          role="log"
          aria-live="off"
          aria-label="What the agent and the contract did"
          tabIndex={0}
          className="absolute inset-0 flex scroll-thin flex-col overflow-y-auto px-3.5 py-2 focus-visible:-outline-offset-2"
          onScroll={({ currentTarget: { scrollHeight, scrollTop, clientHeight } }) => setFollowing(scrollHeight - scrollTop - clientHeight < NEAR_END)}
        >
          <ol className="mt-auto">
            {all.length === 0 && <li className="text-muted-foreground">Nothing has happened yet.</li>}
            {all.map((line) => <Line key={line.id} line={line} />)}
          </ol>
        </div>
        {!following && (
          <Button variant="secondary" size="xs" className="absolute right-4 bottom-2" onClick={() => setFollowing(true)}>
            Newest
            <ArrowDownIcon data-icon="inline-end" />
          </Button>
        )}
      </div>
    </Panel>
  );
}

function Line({ line: { at, tag, text, times, refused } }: { readonly line: LogLine }) {
  return (
    <li className="flex gap-2 leading-[1.6]">
      <time className="shrink-0 text-faint">{clockTime(at, true)}</time>
      <span className={cn("w-11 shrink-0", refused ? "text-line" : TONES[tag])}>{tag}</span>
      <span className={cn("min-w-0 truncate max-xl:whitespace-normal", refused && "font-bold text-line")} title={text}>
        {text}
        {times !== undefined && <span className="text-muted-foreground"> ×{times}</span>}
      </span>
    </li>
  );
}
