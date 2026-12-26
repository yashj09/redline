import { ExternalLinkIcon } from "lucide-react";
import { shortAddress, type TxRecord } from "@/lib/wire";

export function TxLink({ tx }: { tx: TxRecord }) {
  if (tx.explorerUrl === null) {
    return <span className="text-xs text-muted-foreground">Simulated, not on-chain</span>;
  }
  return (
    <a
      href={tx.explorerUrl}
      target="_blank"
      rel="noreferrer"
      className="inline-flex items-center gap-1 font-mono text-xs underline underline-offset-4"
    >
      {shortAddress(tx.hash)}
      <ExternalLinkIcon className="size-3" />
    </a>
  );
}
