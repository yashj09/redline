import { ExternalLinkIcon } from "lucide-react";
import { shortAddress, txExplorerUrl, type TxHash, type TxRecord } from "@/lib/wire";

export function ExplorerLink({ href, children }: { readonly href: string; readonly children: React.ReactNode }) {
  return (
    <a className="link inline-flex items-center gap-1" href={href} target="_blank" rel="noopener">
      {children}
      <ExternalLinkIcon className="size-3.5" aria-hidden="true" />
    </a>
  );
}

export function TxLink({ tx }: { readonly tx: TxRecord }) {
  if (tx.explorerUrl === null) return <span className="text-muted-foreground">Simulated, not on the ledger</span>;
  return <ExplorerLink href={tx.explorerUrl}>{shortAddress(tx.hash)}</ExplorerLink>;
}

export function TxHashLink({ hash }: { readonly hash: TxHash }) {
  return <ExplorerLink href={txExplorerUrl(hash)}>{shortAddress(hash)}</ExplorerLink>;
}
