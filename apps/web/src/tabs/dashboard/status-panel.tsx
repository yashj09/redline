import { lazy, Suspense } from "react";
import { ActivityIcon, BanIcon, CheckIcon, CircleAlertIcon, ClockIcon, GaugeIcon, LockIcon, type LucideIcon } from "lucide-react";
import { nameOf } from "@/app/account-words";
import { useOwner } from "@/app/context";
import type { StatusKind, Tone } from "@/app/status";
import { Boundary } from "@/terminal/boundary";
import { SafetyTests } from "@/terminal/safety-tests";
import { StepButton } from "@/terminal/step-button";
import { useTerminal } from "@/terminal/terminal-context";
import { useStatus } from "@/terminal/use-status";
import { cn } from "@/lib/utils";
import { EvidenceView } from "./evidence";

const Agents = lazy(async () => ({ default: (await import("./agents")).Agents }));
const AskForm = lazy(async () => ({ default: (await import("./ask-form")).AskForm }));

const TONES: Readonly<Record<Tone, string>> = { plain: "", line: "text-line", brake: "text-brake", gain: "text-gain" };

const ICONS: Partial<Readonly<Record<StatusKind, LucideIcon>>> = {
  refused: BanIcon, fine: CheckIcon, returned: CheckIcon, closed: CheckIcon,
  falling: GaugeIcon, "closing-only": GaugeIcon, locked: LockIcon, stopped: LockIcon,
  silent: ClockIcon, claimable: ClockIcon, starting: ClockIcon, asking: ClockIcon,
};

/** What is going on, what it means for the money, what shows it, and what to do next. The one place to look first. */
export function StatusPanel() {
  const { view, live } = useOwner();
  const { editing } = useTerminal();
  const { status, drills, next } = useStatus();
  const { current, all } = view.accounts;
  const { kind, tone, title, text, evidence, step, more, tests } = status;
  const Icon = ICONS[kind] ?? (tone === "brake" ? CircleAlertIcon : ActivityIcon);
  return (
    <section
      data-area="status"
      aria-label="Status"
      className="grid gap-x-9 gap-y-3.5 border border-edge bg-popover px-7 py-5.5 max-lg:p-4 lg:min-h-53 lg:grid-cols-[minmax(0,53fr)_minmax(0,47fr)] lg:grid-rows-[minmax(0,1fr)_auto] max-xl:gap-x-5 max-xl:px-5 short:min-h-47 short:py-3.5"
    >
      <div className="min-w-0">
        <div className="mb-1.5 flex min-h-6 min-w-0 items-center gap-2 max-lg:mb-1 max-lg:min-h-5 short:mb-0.5">
          <Icon aria-hidden="true" className={cn("size-4.5 shrink-0", tone !== "plain" ? TONES[tone] : kind === "trading" || kind === "waiting" ? "text-gain" : "text-primary")} />
          {all.length > 1 ? (
            <Boundary><Suspense fallback={null}><Agents /></Suspense></Boundary>
          ) : (
            <p className="truncate text-xs font-semibold tracking-[0.06em] text-soft uppercase max-lg:text-2xs">
              {current ? nameOf(current, view.options) : "Redline"} <span aria-hidden="true" className="mx-1.5 text-edge">|</span> {current ? "XLM-PERP" : live ? "Stellar testnet" : "Practice"}
            </p>
          )}
        </div>
        <h1 role="status" className="text-verdict text-balance"><span className={TONES[tone]}>{title}</span></h1>
        <p className="mt-1 text-base text-pretty text-soft max-lg:min-h-15 max-lg:text-sm max-xl:text-sm short:mt-0.5 lg:min-h-11">{text}</p>
      </div>
      <div className="flex min-h-26 min-w-0 max-lg:min-h-27 flex-col justify-center border-edge lg:row-span-2 lg:border-l lg:pl-9 max-xl:pl-5 max-lg:pl-0">
        <EvidenceView evidence={evidence} />
      </div>
      <div className="flex min-w-0 flex-wrap items-end gap-3 self-end lg:flex-nowrap max-lg:gap-2.5">
        {editing ? (
          <Boundary><Suspense fallback={<div className="h-11" />}><AskForm /></Suspense></Boundary>
        ) : (
          <>
            <div className="flex shrink-0 flex-wrap gap-3 max-lg:w-full max-lg:gap-2.5">
              <StepButton step={step} main className="max-lg:flex-1" />
              {more.map((other) => <StepButton key={other.label} step={other} />)}
            </div>
            {tests && <SafetyTests drills={drills} next={next} className={cn("max-lg:w-full", more.length > 0 && "lg:max-xl:hidden")} />}
          </>
        )}
      </div>
    </section>
  );
}
