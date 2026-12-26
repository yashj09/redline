import { lazy, Suspense, useEffect, useState } from "react";
import { HOSTED } from "@/lib/build";
import type { RunMode } from "@/lib/wire";
import { openPracticeStore } from "@/practice/open-store";
import { PracticePage } from "@/practice/practice-page";
import type { PracticeStore } from "@/practice/store";
import { AgentOffline } from "@/sections/agent-offline";

const Console = lazy(() => import("@/console/console"));

const DETAILS = "#details";

function useDetailsRoute(): boolean {
  const [open, setOpen] = useState(() => location.hash === DETAILS);
  useEffect(() => {
    const follow = () => {
      const next = location.hash === DETAILS;
      setOpen(next);
      if (next) scrollTo(0, 0);
    };
    addEventListener("hashchange", follow);
    return () => removeEventListener("hashchange", follow);
  }, []);
  return open;
}

type Mode = RunMode | "asking" | "offline";

/** The hosted site is always practice. A local Agent says which mode it runs in. */
function useRunMode(): { readonly mode: Mode; readonly retry: () => void } {
  const [mode, setMode] = useState<Mode>(HOSTED ? "paper" : "asking");
  useEffect(() => {
    if (mode !== "asking") return;
    fetch("/api/health")
      .then((response) => response.json() as Promise<{ runMode: RunMode }>)
      .then(({ runMode }) => setMode(runMode))
      .catch(() => setMode("offline"));
  }, [mode]);
  return { mode, retry: () => setMode("asking") };
}

let practice: PracticeStore | null = null;

export function App() {
  const details = useDetailsRoute();
  const { mode, retry } = useRunMode();

  if (mode === "asking") return null;
  if (mode === "offline") return <AgentOffline onRetry={retry} />;
  if (mode === "paper") practice ??= openPracticeStore();
  if (practice && !details) return <PracticePage store={practice} />;
  return (
    <Suspense fallback={<div className="min-h-svh" />}>
      <Console />
    </Suspense>
  );
}
