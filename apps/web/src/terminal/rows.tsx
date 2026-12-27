import { cn } from "@/lib/utils";

/** Names on the left and what they are on the right, one line each. */
export function Rows({ className, ...props }: React.ComponentProps<"dl">) {
  return <dl className={cn("flex flex-col", className)} {...props} />;
}

export function Row({ name, className, children }: { readonly name: React.ReactNode; readonly className?: string; readonly children: React.ReactNode }) {
  return (
    <div className={cn("flex min-h-7.5 items-center justify-between gap-4 text-muted-foreground max-lg:min-h-7 short:min-h-6.5 shorter:min-h-6", className)}>
      <dt className="flex items-center gap-2 [&_svg]:size-3.5">{name}</dt>
      <dd className="text-right text-foreground">{children}</dd>
    </div>
  );
}
