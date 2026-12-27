import { useOwner } from "@/app/context";
import { hasKey } from "@/app/drills";
import type { Task } from "@/app/owner-view";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";
import { DRILL_KEYS } from "./keys";
import { useTerminal } from "./terminal-context";
import { useDrills } from "./use-drills";

const TASKS: ReadonlySet<Task> = new Set<Task>(["crash", "silence", "again", "passer-by", "demo"]);

/** Break the limit, crash the market, kill the agent. A drill that does not apply says why. */
export function DrillButtons({ className }: { readonly className?: string }) {
  const { drill } = useTerminal();
  const { live, view: { busy } } = useOwner();
  const { drills, lead } = useDrills();
  return (
    <div role="group" aria-label="Try to break it" className={cn("grid grid-cols-3 gap-2.5 md:flex", className)}>
      {drills.map(({ label, action, why }, place) => (
        <Button
          key={DRILL_KEYS[place]!.key}
          size="lg"
          variant={action && lead === place ? (action === "break" ? "line" : "next") : "secondary"}
          disabled={!action}
          aria-keyshortcuts={hasKey(place, live) ? DRILL_KEYS[place]!.key : undefined}
          className="max-md:h-13 max-md:flex-col max-md:gap-0 max-md:px-1 max-md:text-xs max-md:whitespace-normal"
          onClick={() => action && drill(action)}
        >
          {busy && TASKS.has(busy) && !action && lead === null ? (
            <Spinner data-icon="inline-start" className="max-md:hidden" />
          ) : hasKey(place, live) && (
            <Kbd variant={action && lead !== place ? "letter" : "on-fill"} className="max-md:hidden">{DRILL_KEYS[place]!.key}</Kbd>
          )}
          <span className="flex flex-col leading-tight max-md:text-center md:text-left">
            {label}
            {why && <span className="text-xs leading-tight font-normal">{why}</span>}
          </span>
        </Button>
      ))}
    </div>
  );
}
