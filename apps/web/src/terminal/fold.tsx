import { ChevronDownIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";

/** Something to look up rather than read. Its name is always there, the rest on demand. */
export function Fold({ title, note, children }: { readonly title: string; readonly note?: string; readonly children: React.ReactNode }) {
  return (
    <Collapsible className="border-b border-hair last:border-b-0">
      <h2>
        <CollapsibleTrigger render={<Button variant="fold" size="fold" />}>
          {title}
          {note && <span className="ml-auto min-w-0 truncate text-xs font-normal text-muted-foreground max-sm:hidden">{note}</span>}
          <ChevronDownIcon data-icon="inline-end" className="group-aria-expanded/button:rotate-180 max-sm:ml-auto" />
        </CollapsibleTrigger>
      </h2>
      <CollapsibleContent className="px-5 pt-1 pb-4 max-lg:px-3.5">{children}</CollapsibleContent>
    </Collapsible>
  );
}
