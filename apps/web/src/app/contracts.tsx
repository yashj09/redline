import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { LIVE_CHECK_ID, PROOFS } from "@/lib/proof";
import { contractExplorerUrl, parseContractId, shortAddress, type ContractId } from "@/lib/wire";
import { useOwner } from "./context";
import { ExplorerLink } from "./tx-link";

interface Address {
  readonly name: string;
  readonly id: ContractId;
  readonly href: string | null;
}

export function Contracts() {
  const { view, live } = useOwner();
  const { meta, state } = view;
  const contract = (name: string, id: ContractId): Address => ({ name, id, href: contractExplorerUrl(id) });
  const rows: readonly Address[] = [
    ...(state?.strategies ?? []).map(({ mandateId }) => ({
      name: "Your agent\u2019s account",
      id: mandateId,
      href: live ? contractExplorerUrl(mandateId) : null,
    })),
    ...(meta
      ? [
          contract(`${meta.symbol} market`, meta.market),
          contract("Trade router", meta.router),
          contract("USDC token", meta.token),
          ...(meta.adopter ? [contract("Loan adopter", meta.adopter)] : []),
          ...(meta.refinancer ? [contract("Loan refinancer", meta.refinancer)] : []),
          ...meta.lendingPools.map(({ id, name }) => contract(`Blend pool ${name}`, id)),
        ]
      : []),
    contract("The one on the opening page", parseContractId(LIVE_CHECK_ID)),
  ];

  return (
    <Collapsible>
      <CollapsibleTrigger render={<Button variant="link" size="inline" />}>The contracts behind this</CollapsibleTrigger>
      <CollapsibleContent className="flex flex-col gap-4 pt-2 text-note">
        {!live && <p>All of these are on testnet, except your practice account. That one exists only here.</p>}
        <dl>
          {rows.map(({ name, id, href }) => (
            <div key={`${name}-${id}`} className="flex items-baseline justify-between gap-4 border-b py-2.5">
              <dt>{name}</dt>
              <dd>{href ? <ExplorerLink href={href}>{shortAddress(id)}</ExplorerLink> : shortAddress(id)}</dd>
            </div>
          ))}
        </dl>
        <ul>
          {PROOFS.map(({ hash, url, title }) => (
            <li key={hash} className="border-b py-2.5">
              <ExplorerLink href={url}>{title}</ExplorerLink>
            </li>
          ))}
        </ul>
      </CollapsibleContent>
    </Collapsible>
  );
}
