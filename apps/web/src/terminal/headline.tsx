import { lazy, Suspense } from "react";
import { useOwner } from "@/app/context";
import { headlineFor, needsOwnerFirst } from "@/app/drills";
import { Boundary } from "./boundary";
import { DrillButtons } from "./drill-buttons";
import { useDrills } from "./use-drills";

const Needs = lazy(async () => ({ default: (await import("./owner-line")).Needs }));
const Agents = lazy(async () => ({ default: (await import("./owner-line")).Agents }));

const TONES = { line: "text-line", brake: "text-brake", gain: "text-gain" } as const;

/** One line that says what this is, what is happening to the money, or what the agent needs from its owner. */
export function Headline() {
  const { view } = useOwner();
  const { accounts: { current, all }, payout } = view;
  const { phase } = useDrills();
  if (current && needsOwnerFirst(current)) return <Boundary><Suspense fallback={null}><Needs account={current} /></Suspense></Boundary>;
  const { text, strong, tone } = headlineFor(phase, current, payout);
  return (
    <div className="flex items-center justify-between gap-x-6 gap-y-2 max-md:flex-col max-md:items-stretch md:mx-3.5 md:min-h-11.5">
      <div className="flex min-w-0 flex-col gap-2">
        <h1 role="status" className="text-xl font-bold tracking-[-0.02em] text-pretty max-[1400px]:text-base">
          {text} <span className={TONES[tone]}>{strong}</span>
        </h1>
        {all.length > 1 && <Boundary><Suspense fallback={null}><Agents /></Suspense></Boundary>}
      </div>
      <DrillButtons className="shrink-0 max-md:hidden" />
    </div>
  );
}
