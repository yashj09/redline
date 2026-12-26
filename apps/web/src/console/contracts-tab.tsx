import { LIVE_CHECK_ID, PROOFS } from "@/lib/proof";
import { contractExplorerUrl, parseContractId, type ConsoleMeta, type ContractId, type StrategyRow } from "@/lib/wire";
import { Block } from "./block";
import { ExplorerLink } from "./tx-link";

interface ContractsTabProps {
  readonly meta: ConsoleMeta | null;
  readonly accounts: readonly StrategyRow[];
  readonly live: boolean;
}

interface Address {
  readonly name: string;
  readonly id: string;
  readonly href: string | null;
}

export function ContractsTab({ meta, accounts, live }: ContractsTabProps) {
  const contract = (name: string, id: ContractId): Address => ({ name, id, href: contractExplorerUrl(id) });
  const shared: Address[] = [
    contract("The contract the stage asks", parseContractId(LIVE_CHECK_ID)),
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
  ];
  const yours = accounts.map(({ mandateId }): Address => ({
    name: "Account",
    id: mandateId,
    href: live ? contractExplorerUrl(mandateId) : null,
  }));

  return (
    <>
      <Block title="On testnet" text="Deployed contracts anyone can read.">
        <Addresses rows={shared} />
      </Block>
      <Block
        title="Your accounts"
        text={live ? "Each account is its own contract." : "Practice accounts exist only in this page, so no explorer can show them."}
      >
        {yours.length > 0 ? <Addresses rows={yours} /> : <p className="text-muted-foreground">None yet.</p>}
      </Block>
      <Block title="Submitted proof">
        <ul>
          {PROOFS.map(({ hash, url, title }) => (
            <li key={hash} className="border-b py-3 first:pt-0">
              <ExplorerLink href={url}>{title}</ExplorerLink>
            </li>
          ))}
        </ul>
      </Block>
    </>
  );
}

function Addresses({ rows }: { readonly rows: readonly Address[] }) {
  return (
    <dl>
      {rows.map(({ name, id, href }) => (
        <div key={id} className="grid gap-x-6 border-b py-3 first:pt-0 sm:grid-cols-[14rem_minmax(0,1fr)]">
          <dt className="font-[650]">{name}</dt>
          <dd className="min-w-0 font-mono text-sm break-all">
            {href ? (
              <a className="link" href={href} target="_blank" rel="noopener">
                {id}
              </a>
            ) : (
              id
            )}
          </dd>
        </div>
      ))}
    </dl>
  );
}
