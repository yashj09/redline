import { useOwner } from "@/app/context";
import { nameOf } from "@/app/account-words";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { Table, TableBody, TableCell, TableRow } from "@/components/ui/table";
import { HOSTED } from "@/lib/build";
import { usd } from "@/lib/money";
import { LIVE_CHECK_ID, REPO_URL } from "@/lib/proof";
import { contractExplorerUrl, shortAddress } from "@/lib/units";
import type { ContractId } from "@/lib/wire";
import { Failure } from "@/terminal/failure";
import { ExplorerLink } from "@/terminal/links";
import { Panel, PanelBody } from "@/terminal/panel";
import { LoanPanel } from "./loan/loan";
import { PROOFS } from "./proofs";

/** What is real and what is practice, the proof, and what the contract leaves to you. */
export default function Contract() {
  const { view, live } = useOwner();
  const { current } = view.accounts;
  const loans = live && current && (current.status !== "closed" || current.row.lending.loan);
  return (
    <div className="grid h-full min-h-0 gap-2.5 md:grid-cols-2 xl:grid-cols-[minmax(0,5fr)_minmax(0,5fr)_minmax(0,4fr)] md:max-xl:auto-rows-max md:max-xl:overflow-y-auto">
      <div className="flex min-w-0 flex-col gap-2.5 xl:min-h-0">
        {live ? <Wallet /> : null}
        <RealAndPractice />
      </div>
      <div className="flex min-w-0 flex-col gap-2.5 xl:min-h-0">
        <Proof />
        <Contracts />
      </div>
      <div className="flex min-w-0 flex-col gap-2.5 xl:min-h-0 md:max-xl:col-span-2">
        {loans && <LoanPanel account={current} />}
        {!loans && <WhatItDoes />}
        {!loans && <NotForYou />}
      </div>
      {loans && (
        <div className="grid gap-2.5 md:col-span-full md:grid-cols-[2fr_3fr]">
          <WhatItDoes />
          <NotForYou />
        </div>
      )}
    </div>
  );
}

type Fact = readonly [what: string, real: boolean, text: string];

const PRACTICE: readonly Fact[] = [
  ["The refusal", true, "Your browser asks the deployed contract on Stellar testnet. It answers without anything being submitted."],
  ["Its limit", true, "$20.00, stored in that contract. This page can\u2019t change it."],
  ["The agent", true, "The same strategy and risk code that trades on testnet, making its own decisions."],
  ["The transactions", true, "The four listed here were submitted to testnet, and are on the public ledger."],
  ["Past prices", true, "XLM trades against USDC on the Stellar mainnet, read from Horizon. They are moved a few basis points to meet the agent\u2019s first price."],
  ["The price", false, "It starts from the live one, then follows a script, so the crash happens when you press the key."],
  ["The money", false, "Trades here are simulated. Nobody gains or loses anything."],
  ["The clock", false, "It runs at 10x, so a minute of missed check-ins takes about six seconds."],
  ["The check-ins", false, "Simulated too. Nothing is sent to Stellar to keep this account open."],
];
const LIVE: readonly Fact[] = [
  ["The contracts", true, "Your agent\u2019s account is a contract on Stellar testnet. It holds the money and checks every trade."],
  ["The transactions", true, "Every trade, check-in and change is submitted to testnet, and is on the public ledger."],
  ["The price", true, "Read from the XLM/USDC order book on the Stellar mainnet, until you script it. Trades on a scripted price are real testnet trades."],
  ["The money", false, "It is test money, with no value."],
];

function RealAndPractice() {
  const { live } = useOwner();
  return (
    <Panel title={live ? "What is real" : "Real and practice"} note={live ? "testnet" : HOSTED ? "reloading clears the practice part" : "practice lasts until you stop the local agent"} className="xl:min-h-0 xl:flex-1">
      <div className="min-h-0 flex-1 scroll-thin overflow-y-auto">
        <Table>
          <TableBody>
            {(live ? LIVE : PRACTICE).map(([what, real, text]) => (
              <TableRow key={what}>
                <TableCell className="py-2.5 pr-0 align-top">
                  <Badge variant={real ? "real" : "practice"}>{real ? "REAL" : live ? "TEST" : "PRACTICE"}</Badge>
                </TableCell>
                <TableCell className="w-full py-2.5 align-top whitespace-normal">
                  <b className="block font-bold">{what}</b>
                  <span className="text-pretty text-muted-foreground">{text}</span>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </Panel>
  );
}

function Proof() {
  return (
    <Panel title="Proof" note="submitted to Stellar testnet" className="shrink-0">
      <ul>
        {PROOFS.map(({ hash, url, title, detail, failed }) => (
          <li key={hash} className="flex flex-col gap-0.5 border-b border-hair px-3.5 py-2.5 last:border-0">
            <span className="flex items-baseline justify-between gap-4">
              <b className="font-bold text-pretty">{title}</b>
              <ExplorerLink href={url}>{hash.slice(0, 8)}</ExplorerLink>
            </span>
            <span className="text-pretty text-muted-foreground">{failed && <span className="text-line">Failed on purpose. </span>}{detail}</span>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

function Contracts() {
  const { view, live } = useOwner();
  const { meta, options, accounts: { all } } = view;
  const contract = (name: string, id: ContractId) => ({ name, id, href: contractExplorerUrl(id) as string | null });
  const rows = [
    contract("The one the prompt asks", LIVE_CHECK_ID),
    ...all.map((account) => ({ name: `${nameOf(account, options)}, its account`, id: account.id, href: live ? contractExplorerUrl(account.id) : null })),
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
  return (
    <Panel title="Contracts" note={<ExplorerLink href={REPO_URL}>source</ExplorerLink>} className="xl:min-h-24 xl:flex-1">
      <div className="min-h-0 flex-1 scroll-thin overflow-y-auto py-1">
        <Table>
          <TableBody>
            {rows.map(({ name, id, href }) => (
              <TableRow key={`${name}-${id}`} className="border-0">
                <TableCell className="py-1 whitespace-normal">{name}</TableCell>
                <TableCell className="py-1 text-right">
                  {href ? <ExplorerLink href={href}>{shortAddress(id)}</ExplorerLink> : <span className="text-brake">practice, only here</span>}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </Panel>
  );
}

const CHECKS = [
  "refuses a trade over your limit, before it happens",
  "refuses a trade with too little money behind it",
  "sends money only to your wallet",
  "lets nobody but you raise a limit or restart it",
  "lets anyone close the account once the agent goes silent",
] as const;

function WhatItDoes() {
  return (
    <Panel title="What it does" note="the contract" className="shrink-0">
      <PanelBody><Lines sign="+" tone="text-gain" lines={CHECKS} /></PanelBody>
    </Panel>
  );
}

const LEFT_TO_YOU = [
  "It does not measure losses. The agent does, and a fast market can overshoot its brake.",
  "It does not stop a trade inside your limit from losing. All the money behind a trade can go.",
  "Leverage is checked when a trade opens. It can rise after that, as the price moves.",
  "It can\u2019t close an open trade without a fresh price, signed by our price signer. If that is offline, closing has to wait.",
  "A trade can\u2019t be sold in its first 30 seconds, whoever asks.",
  "It runs on testnet and has not been audited.",
] as const;

function NotForYou() {
  return (
    <Panel title="What it can’t do for you" className="xl:min-h-0 xl:flex-1">
      <PanelBody className="scroll-thin overflow-y-auto"><Lines sign="−" tone="text-brake" lines={LEFT_TO_YOU} /></PanelBody>
    </Panel>
  );
}

function Lines({ sign, tone, lines }: { readonly sign: string; readonly tone: string; readonly lines: readonly string[] }) {
  return (
    <ul className="flex flex-col gap-2">
      {lines.map((line) => (
        <li key={line} className="flex gap-2.5">
          <span aria-hidden="true" className={tone}>{sign}</span>
          <span className="text-pretty">{line}</span>
        </li>
      ))}
    </ul>
  );
}

/** Live only: whose testnet money this is. */
function Wallet() {
  const { store, view, wallet } = useOwner();
  const owner = view.state?.owner;
  const { busy, accounts } = view;
  // A new demo wallet replaces the only one that can take the money out of these.
  const needed = owner?.kind === "demo" && accounts.open.length + accounts.owing.length > 0;
  return (
    <Panel title="Wallet" note={owner ? shortAddress(owner.address) : "not connected"} className="shrink-0">
      <PanelBody className="flex flex-col gap-3">
        <p>
          {owner ? `${owner.kind === "demo" ? "A demo wallet" : "Your own wallet"}${wallet === null ? "." : `, with ${usd(wallet)} of test USDC.`}` : "Connect one to set up an agent."}
        </p>
        <div className="flex flex-wrap gap-2.5">
          <Button variant="secondary" disabled={busy !== null} onClick={() => void store.connectWallet()}>
            {busy === "connect-wallet" && <Spinner data-icon="inline-start" />}
            {owner?.kind === "wallet" ? "Connect another wallet" : "Connect your own"}
          </Button>
          {!needed && (
            <Button variant="secondary" disabled={busy !== null} onClick={() => void store.connectDemo()}>
              {busy === "connect-demo" && <Spinner data-icon="inline-start" />}
              {owner?.kind === "demo" ? "Make a new demo wallet" : "Use a demo wallet"}
            </Button>
          )}
        </div>
        <Failure tasks={["connect-demo", "connect-wallet"]} />
      </PanelBody>
    </Panel>
  );
}
