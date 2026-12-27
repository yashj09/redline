import { lazy, Suspense, useEffect } from "react";
import { useOwner } from "@/app/context";
import { needsOwnerFirst } from "@/app/drills";
import { DrillButtons } from "@/terminal/drill-buttons";
import { Boundary } from "@/terminal/boundary";
import { Panel } from "@/terminal/panel";
import { ChartPanel } from "./chart-panel";
import { LimitPanel } from "./limit-panel";

const Rules = lazy(async () => ({ default: (await import("./live-panels")).Rules }));
const Below = lazy(async () => ({ default: (await import("./live-panels")).Below }));

export function Dashboard() {
  const { store, view } = useOwner();
  const { current, open, owing } = view.accounts;
  // Money that is still at work comes before an account that has closed. One with a loan left stays, because it needs its owner.
  const looksBack = current?.status === "closed" && open.length > 0 && !owing.includes(current);
  useEffect(() => {
    if (looksBack) store.showOpen();
  }, [looksBack, store]);
  return (
    <div className="dashboard">
      <div className="dashboard-prices">
        <ChartPanel />
        <div className="dashboard-below">
          <Boundary>
            <Suspense fallback={<BelowFrames />}>
              <Below />
            </Suspense>
          </Boundary>
        </div>
      </div>
      <div className="dashboard-rules">
        <LimitPanel />
        {!(current && needsOwnerFirst(current)) && (
          <div data-area="drills" className="md:hidden">
            <DrillButtons />
          </div>
        )}
        <Boundary>
          <Suspense fallback={<RulesFrames />}>
            <Rules />
          </Suspense>
        </Boundary>
      </div>
    </div>
  );
}

/* The panels still to come, empty, in the size they will have. */

const BelowFrames = () => (
  <>
    <Panel area="position" title="Position" className="max-md:h-60" />
    <Panel area="log" title="Log" className="max-md:h-72" />
  </>
);

const RulesFrames = () => (
  <>
    <Panel area="risk" title="Risk" className="h-40.5" />
    <Panel area="agent" title="Agent" className="max-md:h-60" />
  </>
);
