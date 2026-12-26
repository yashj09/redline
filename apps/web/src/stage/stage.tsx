import { useState } from "react";
import { ArrowUpIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { formatPrice18 } from "@/lib/wire";
import type { PracticeStore, PracticeView } from "@/practice/store";
import { Answer, Tries } from "./answer";
import { Figures, usePainter } from "./figures";
import { Handle } from "./handle";
import { Moves } from "./moves";
import { LIMIT } from "./machine";
import { usd } from "./money";
import "./stage.css";

interface StageProps {
  readonly store: PracticeStore;
  readonly view: PracticeView;
  readonly header: React.ReactNode;
}

export function Stage({ store, view, header }: StageProps) {
  const { scene, feed, clockSpeed } = view;
  const { nodeRef, painter } = usePainter(store);
  const [keyboard, setKeyboard] = useState(false);
  const { voice, answer, trouble } = scene;
  const crashing = scene.phase === "falling" || scene.phase === "closing-only";
  const headline = !voice && !scene.refused && scene.ghost === null;

  return (
    <section className="stage" ref={nodeRef("stage")} aria-label="The agent and your limit">
      {header}

      <div className="grid items-end px-gutter pb-3.5 sm:pb-5 lg:pb-6">
        <div className={cn("stage-voice", !headline && "invisible")}>
          <h1>A trading agent that can’t cross your line.</h1>
          <p>You set the limit in a Stellar contract. The agent trades on its own. Past the line, the contract says no.</p>
        </div>
        <div className={cn("stage-voice", !voice && "invisible")} aria-hidden="true">
          <div>{voice?.title}</div>
          <p>{voice?.detail}</p>
        </div>
      </div>

      <div className="relative z-5 flex items-center justify-between bg-line px-gutter text-xs font-[620] whitespace-nowrap text-white min-[380px]:text-[0.8125rem] sm:text-[0.9375rem]">
        <span>Your limit {usd(LIMIT)}</span>
        <span className="tabular-nums">
          {scene.note.map(({ text, wide }, index) => (
            <span key={index} className={cn(wide && "max-[760px]:hidden")}>
              {index > 0 && " · "}
              {text}
            </span>
          ))}
        </span>
      </div>

      <div className="stage-field" ref={nodeRef("field")}>
        <Figures nodeRef={nodeRef} />
        <div className={cn("stage-brake", !scene.loss && "invisible")} ref={nodeRef("brake")}>
          <p>The agent brakes here. Fast markets can overshoot.</p>
        </div>
        <Handle store={store} scene={scene} painter={painter} nodeRef={nodeRef} onKeyboard={setKeyboard} />
        {scene.empty && (
          <p className="stage-empty">
            <b>$0.00</b> {scene.empty}
          </p>
        )}
        <div className={cn("stage-prompt", !scene.room && "invisible")} ref={nodeRef("prompt")}>
          <span className="flex items-center gap-[0.35em]">
            <ArrowUpIcon aria-hidden="true" strokeWidth={3.2} />
            {keyboard ? "Arrow up, then Enter" : "Drag it past the line"}
          </span>
          <span className="text-sm font-medium tracking-normal text-muted-foreground sm:text-base">{scene.room}</span>
        </div>
        {answer && (
          <Answer answer={answer}>
            <div className="max-[760px]:hidden">
              <Tries onTry={store.try} />
            </div>
          </Answer>
        )}
      </div>

      <div className="stage-floor" aria-hidden="true">
        <i ref={nodeRef("fuse")} />
      </div>

      <div className="flex items-center justify-between gap-6 px-gutter">
        {answer && (
          <div className="min-[761px]:hidden">
            <Tries onTry={store.try} inline />
          </div>
        )}
        <p
          className={cn(
            "text-sm leading-snug font-[620] tracking-[-0.01em] sm:text-[1.0625rem]",
            answer && "max-[760px]:hidden",
          )}
        >
          <span className="max-[760px]:block">{scene.status}</span> {scene.statusWhy}
        </p>
        {trouble ? (
          <Button size="sm" variant="outline" onClick={() => store.act("start")}>
            {trouble.retry}
          </Button>
        ) : (
          <p className={cn("text-right text-sm text-muted-foreground sm:text-[0.9375rem]", !crashing && "max-[760px]:hidden")}>
            {scene.hint}
          </p>
        )}
      </div>

      <Moves moves={scene.moves} lead={scene.lead} onMove={store.act} />

      <div className="flex items-center justify-between px-gutter text-xs text-muted-foreground min-[380px]:text-[0.8125rem] sm:text-[0.9375rem]">
        <div className="flex gap-3 whitespace-nowrap sm:gap-6.5">
          <span>Practice money</span>
          <span className="max-[350px]:hidden">{clockSpeed > 1 ? `${clockSpeed}x speed` : "Real-time clock"}</span>
          <span className="tabular-nums">
            {feed?.source === "live" ? "Live price" : "Scripted price"}
            {feed && <b className="font-semibold text-foreground max-[760px]:hidden"> {formatPrice18(feed.price)}</b>}
          </span>
        </div>
        <Button variant="link" size="text" onClick={() => store.act("start")}>
          Start over
        </Button>
      </div>

      <p className="sr-only" role="status">
        {scene.spoken}
      </p>
      <p className="sr-only" id="stage-keys">
        Arrow keys change the size by one dollar. Hold Shift for one cent. Press Enter to ask the contract.
      </p>
    </section>
  );
}
