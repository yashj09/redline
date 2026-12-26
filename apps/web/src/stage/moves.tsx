import { Button } from "@/components/ui/button";
import type { MoveAction } from "./move-rules";
import type { Scene } from "./scene";

interface MovesProps {
  readonly moves: Scene["moves"];
  readonly lead: Scene["lead"];
  readonly onMove: (action: MoveAction) => void;
}

/** Break the limit, crash the market, kill the agent. A move that does not apply says why. */
export function Moves({ moves, lead, onMove }: MovesProps) {
  return (
    <div
      role="group"
      aria-label="Try to break it"
      className="mx-gutter grid grid-cols-3 gap-0.5 border-2 border-foreground bg-foreground"
    >
      {moves.map((move, index) => (
        <Button
          key={index}
          size="move"
          variant={move.action && lead === index ? "move-lead" : "move"}
          disabled={!move.action}
          onClick={() => move.action && onMove(move.action)}
        >
          {move.label}
          {!move.action && <span className="text-xs font-medium tracking-normal tabular-nums sm:text-sm">{move.why}</span>}
        </Button>
      ))}
    </div>
  );
}
