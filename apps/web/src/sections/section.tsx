import { cn } from "@/lib/utils";

interface SectionProps {
  readonly title: string;
  readonly id?: string;
  readonly className?: string;
  readonly children: React.ReactNode;
}

export function Section({ title, id, className, children }: SectionProps) {
  return (
    <section id={id} className={cn("px-gutter pt-[clamp(4.5rem,11vw,9.5rem)]", className)}>
      <h2 className="max-w-[12em] text-display text-balance">{title}</h2>
      {children}
    </section>
  );
}
