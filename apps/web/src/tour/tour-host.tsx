import { lazy, Suspense, useEffect, useRef } from "react";
import { NO_ASK } from "@/app/ask";
import { useOwner } from "@/app/context";
import { useTab } from "@/app/route";
import { Boundary } from "@/terminal/boundary";
import { useTerminal } from "@/terminal/terminal-context";
import { useStatus } from "@/terminal/use-status";
import { hadTour, keepTour } from "./seen";

const loadTour = () => import("./tour");
const Tour = lazy(loadTour);
/** Long enough to see the terminal before something stands over it. */
const LOOK_FIRST_MS = 1_200;

/** The tour, for whoever asks for it and once by itself for someone new. */
export function TourHost() {
  const { touring, tour, endTour } = useTerminal();
  const ready = useReadyForTour();
  // Someone who starts using the terminal by themselves does not need to be interrupted.
  const acted = useActed();
  const offered = useRef(hadTour());

  useEffect(() => {
    if (acted) offered.current = true;
    if (!ready || offered.current) return;
    void loadTour().catch(() => undefined);
    const timer = setTimeout(() => {
      offered.current = true;
      tour();
    }, LOOK_FIRST_MS);
    return () => clearTimeout(timer);
  }, [ready, acted, tour]);

  if (!touring) return null;
  return (
    <Boundary>
      <Suspense fallback={null}>
        <Tour
          onEnd={() => {
            keepTour();
            endTour();
          }}
        />
      </Suspense>
    </Boundary>
  );
}

/** The agent is trading, so every step has something to show. */
function useReadyForTour(): boolean {
  const { phase } = useStatus();
  return useTab() === "dashboard" && phase === "trading";
}

function useActed(): boolean {
  const { ask, busy } = useOwner().view;
  const { open } = useTerminal();
  const tab = useTab();
  return ask !== NO_ASK || open !== null || tab !== "dashboard" || (busy !== null && busy !== "demo");
}
