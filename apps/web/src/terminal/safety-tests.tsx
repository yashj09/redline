import { CheckIcon } from "lucide-react";
import { useOwner } from "@/app/context";
import type { Drills, Place } from "@/app/drills";
import { keyOf } from "@/app/status";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { cn } from "@/lib/utils";
import { useTerminal } from "./terminal-context";

function caption(drills: Drills, next: Place | null): string {
  const passed = drills.filter((drill) => drill.passed).length;
  const waits = next === null ? null : drills[next];
  if (waits?.why) return `${waits.name}: ${waits.why}`;
  return passed === 0 ? "try to break it" : `${passed} of 3 passed`;
}

/** Three things that must hold, how far someone is through them, and why one has to wait. */
export function SafetyTests({ drills, next, className }: { readonly drills: Drills; readonly next: Place | null; readonly className?: string }) {
  const { act } = useTerminal();
  const { live } = useOwner();
  return (
    <div role="group" aria-label="Safety tests" className={cn("flex min-w-0 flex-col justify-between gap-0.5 max-lg:gap-1.5 lg:h-11", className)}>
      <p className="truncate text-xs leading-4 text-muted-foreground">
        <span className="font-semibold text-soft">Safety tests</span> {caption(drills, next)}
      </p>
      <div className="grid grid-cols-3 gap-1.5 lg:flex">
        {/* On testnet the other two move real test money, so the page does not point at them. */}
        {drills.map(({ name, label, action, passed, why }, place) => {
          const key = keyOf(action, live);
          return (
            <Button
              key={name}
              variant={passed ? "passed" : place === next && (place === 0 || !live) ? "next" : "test"}
              size="test"
              disabled={why !== null}
              title={why ? `${label}: ${why}` : label}
              aria-label={`Safety test ${place + 1}, ${name}: ${label}${passed ? ", passed" : ""}${why ? `, not now: ${why}` : ""}`}
              aria-keyshortcuts={key ?? undefined}
              onClick={() => act(action)}
            >
              {passed ? <CheckIcon data-icon="inline-start" strokeWidth={3} /> : <span aria-hidden="true" className="text-muted-foreground">{place + 1}</span>}
              {name}
              {key && why === null && <Kbd variant="letter" className="max-xl:hidden">{key}</Kbd>}
            </Button>
          );
        })}
      </div>
    </div>
  );
}
