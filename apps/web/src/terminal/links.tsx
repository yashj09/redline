import { ArrowUpRightIcon } from "lucide-react";
import { shortAddress } from "@/lib/units";
import type { TxRecord } from "@/lib/wire";

export function ExplorerLink({ href, children }: { readonly href: string; readonly children: React.ReactNode }) {
  return (
    <a className="link inline-flex items-center gap-0.5 whitespace-nowrap" href={href} target="_blank" rel="noopener">
      {children}
      <ArrowUpRightIcon className="size-3.5" aria-label="opens a new page" />
    </a>
  );
}

export function TxLink({ tx }: { readonly tx: Pick<TxRecord, "hash" | "explorerUrl"> }) {
  if (tx.explorerUrl === null) return <>Practice money, so nothing was sent to Stellar.</>;
  return <ExplorerLink href={tx.explorerUrl}>transaction {shortAddress(tx.hash)}</ExplorerLink>;
}
