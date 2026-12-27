import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import type { Task } from "@/app/owner-view";
import { useOwner } from "@/app/context";
import { useTab } from "@/app/route";
import { failsAtTop } from "./failure-place";
import { useTerminal } from "./terminal-context";

/** What went wrong with one of these tasks, and what to do about it. */
export function Failure({ tasks, className }: { readonly tasks: readonly Task[]; readonly className?: string }) {
  const { failure } = useOwner().view;
  if (!failure || !tasks.includes(failure.task)) return null;
  return (
    <Alert variant="destructive" className={className}>
      <AlertTitle>{failure.unknown ? "Nobody said how that ended." : "That didn\u2019t go through."}</AlertTitle>
      <AlertDescription>{failure.text}</AlertDescription>
    </Alert>
  );
}

/** A failure that no window or tab in sight tells. */
export function TopFailure({ className }: { readonly className?: string }) {
  const { failure } = useOwner().view;
  const { open } = useTerminal();
  const tab = useTab();
  return failure && failsAtTop(failure.task, { tab, open }) ? <Failure tasks={[failure.task]} className={className} /> : null;
}
