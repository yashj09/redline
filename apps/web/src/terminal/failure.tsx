import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import type { Task } from "@/app/owner-view";
import { useOwner } from "@/app/context";

/** What went wrong with one of these tasks, and what to do about it. */
export function Failure({ tasks, className }: { readonly tasks: readonly Task[]; readonly className?: string }) {
  const { failure } = useOwner().view;
  if (!failure || !tasks.includes(failure.task)) return null;
  return (
    <Alert variant="destructive" className={className}>
      <AlertTitle>That didn’t go through.</AlertTitle>
      <AlertDescription>{failure.text}</AlertDescription>
    </Alert>
  );
}
