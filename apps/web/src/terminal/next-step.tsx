import { ArrowRightIcon } from "lucide-react";
import { go, type Tab } from "@/app/route";
import type { Act } from "@/app/status";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { StepButton } from "./step-button";
import { useStatus } from "./use-status";

const PLACES: Partial<Readonly<Record<Act, Tab>>> = { setup: "strategy", rules: "strategy", loan: "contract", journal: "journal" };

/** Where someone does it. Most of it is on the Dashboard. */
export const placeOf = (act: Act): Tab => PLACES[act] ?? "dashboard";

/** What the Dashboard says to do next, for a tab that has nothing more pressing. */
export function NextStep({ here }: { readonly here: Tab }) {
  const { step } = useStatus().status;
  // Its letter only works where the status is in sight.
  if (step.act && placeOf(step.act) !== here) return <StepButton main step={{ ...step, key: null }} className="max-lg:w-full" />;
  return (
    <Button size="xl" className="max-lg:w-full" onClick={() => go("dashboard")}>
      Back to the Dashboard
      <Kbd variant="on-fill" className="max-lg:hidden">d</Kbd>
      <ArrowRightIcon data-icon="inline-end" />
    </Button>
  );
}
