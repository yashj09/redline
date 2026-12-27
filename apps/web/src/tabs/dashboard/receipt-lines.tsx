import type { Receipt, Tone } from "@/app/status";
import { cn } from "@/lib/utils";

const TONES: Readonly<Record<Tone, string>> = { plain: "", line: "text-line", brake: "text-brake", gain: "text-gain" };

/** Who gets what. */
export function ReceiptLines({ lines, total }: Receipt) {
  return (
    <dl className="flex flex-col gap-2.5 text-base max-lg:gap-2 max-lg:text-sm short:gap-1.5">
      {lines.map(([name, amount]) => (
        <div key={name} className="flex items-baseline justify-between gap-4">
          <dt className="text-soft">{name}</dt>
          <dd className="font-semibold">{amount}</dd>
        </div>
      ))}
      {total && (
        <div className={cn("flex items-baseline justify-between gap-4", lines.length > 0 && "border-t border-edge pt-2.5")}>
          <dt className="text-soft">{total.name}</dt>
          <dd className="text-figure"><span className={TONES[total.tone]}>{total.amount}</span></dd>
        </div>
      )}
    </dl>
  );
}
