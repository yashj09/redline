import { ArrowRightIcon } from "lucide-react";
import { useOwner } from "@/app/context";
import type { Task } from "@/app/owner-view";
import type { Act, Step } from "@/app/status";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";
import { useTerminal } from "./terminal-context";

/** The task each of these starts. The others only open something, or ask. */
const TASKS: Partial<Readonly<Record<Act, Task>>> = { crash: "crash", kill: "silence", restart: "again", close: "passer-by", start: "demo" };

interface StepButtonProps {
  readonly step: Step;
  /** What to do next, rather than another way on. */
  readonly main?: boolean;
  readonly className?: string;
}

/** One thing to do. With nothing to press, it says what to wait for in the same place. */
export function StepButton({ step: { label, act, key }, main = false, className }: StepButtonProps) {
  const { act: run } = useTerminal();
  const { busy } = useOwner().view;
  const task = act && TASKS[act];
  if (!act) {
    return (
      <p role="status" className={cn("flex h-11 items-center gap-2.5 rounded-lg border border-dashed border-edge px-4 text-sm font-semibold whitespace-nowrap max-lg:justify-center", className)}>
        <Spinner className="text-muted-foreground" />
        {label}
      </p>
    );
  }
  return (
    <Button variant={main ? "default" : "outline"} size="xl" disabled={task !== undefined && busy !== null} aria-keyshortcuts={key ?? undefined} className={cn("max-lg:gap-2.5 max-lg:px-3 max-xl:gap-2.5", className)} onClick={() => run(act)}>
      {task && busy === task && <Spinner data-icon="inline-start" />}
      {label}
      {key && <Kbd variant={main ? "on-fill" : "default"} className="max-lg:hidden">{key}</Kbd>}
      {main && <ArrowRightIcon data-icon="inline-end" />}
    </Button>
  );
}
