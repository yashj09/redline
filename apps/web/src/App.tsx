import { lazy, Suspense, useEffect, useState } from "react";
import { go, useRoute } from "@/app/route";
import { HOSTED } from "@/lib/build";
import type { RunMode } from "@/lib/wire";
import { openPracticeStore } from "@/practice/open-store";
import { PracticePage } from "@/practice/practice-page";
import type { PracticeStore } from "@/practice/store";
import { AgentOffline } from "@/sections/agent-offline";

const loadApp = () => import("@/app/owner-app");
const OwnerApp = lazy(loadApp);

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

/** Opened by the opening page, and kept from then on, so its agent survives a visit to the app. */
let practice: PracticeStore | null = null;

const practiceIsStarting = (): boolean => {
  const stage = practice?.getStage();
  return stage !== undefined && stage.mandate === null && stage.trouble === null;
};

export function App() {
  const route = useRoute();
  const { mode, retry } = useRunMode();
  const opening = mode === "paper" && route === null;

  useEffect(() => {
    if (mode === "live" && route === null) go("home", { replace: true });
  }, [mode, route]);

  if (mode === "asking") return null;
  if (mode === "offline") return <AgentOffline onRetry={retry} />;
  if (opening) {
    practice ??= openPracticeStore();
    return <PracticePage store={practice} onNearApp={() => void loadApp()} />;
  }
  if (route === null) return null;
  return (
    <Suspense fallback={<div className="min-h-svh" />}>
      <OwnerApp route={route} arriving={practiceIsStarting} />
    </Suspense>
  );
}
