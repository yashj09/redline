import { ExternalLinkIcon } from "lucide-react";
import { shortAddress, type TxRecord } from "@/lib/wire";

export function ExplorerLink({ href, children }: { readonly href: string; readonly children: React.ReactNode }) {
  return (
    <a className="link inline-flex items-baseline gap-1 font-semibold" href={href} target="_blank" rel="noopener">
      {children}
      <ExternalLinkIcon className="size-[0.8em] self-center" aria-hidden="true" />
    </a>
  );
}

export function TxLink({ tx }: { readonly tx: Pick<TxRecord, "hash" | "explorerUrl"> }) {
  if (tx.explorerUrl === null) return <>Practice money, so nothing was sent to Stellar.</>;
  return <ExplorerLink href={tx.explorerUrl}>See transaction {shortAddress(tx.hash)}</ExplorerLink>;
}
