import { lazy, Suspense, useEffect } from "react";
import { useOwner } from "@/app/context";
import { Boundary } from "@/terminal/boundary";
import { Panel } from "@/terminal/panel";
import { ChartPanel } from "./chart-panel";
import { StatusPanel } from "./status-panel";

const loadLive = () => import("./live-panels");
const AccountPanel = lazy(async () => ({ default: (await loadLive()).AccountPanel }));
const ActivityPanel = lazy(async () => ({ default: (await loadLive()).ActivityPanel }));

/** The status first. Below it the price, the account, and the last things that happened. */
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
      <StatusPanel />
      <ChartPanel />
      <Boundary>
        <Suspense fallback={<Panel area="account" title="Account" className="max-lg:min-h-55" />}><AccountPanel /></Suspense>
      </Boundary>
      <Boundary>
        <Suspense fallback={<Panel area="activity" title="Recent activity" className="h-48.5 max-lg:hidden" />}><ActivityPanel /></Suspense>
      </Boundary>
    </div>
  );
}
