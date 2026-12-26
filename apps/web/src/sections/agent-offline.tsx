import { Button } from "@/components/ui/button";

export function AgentOffline({ onRetry }: { readonly onRetry: () => void }) {
  return (
    <main className="flex min-h-svh flex-col items-start justify-center gap-6 px-gutter">
      <h1 className="max-w-[12em] text-display">The local agent isn’t answering.</h1>
      <p className="text-lede">
        Start it with <code>pnpm demo</code>, then try again.
      </p>
      <Button size="lg" onClick={onRetry}>
        Try again
      </Button>
    </main>
  );
}
