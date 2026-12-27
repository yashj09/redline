import { BanIcon, CheckIcon } from "lucide-react";
import { ASKED_LIMIT } from "@/app/ask";
import { nameOf } from "@/app/account-words";
import { useOwner } from "@/app/context";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { Table, TableBody, TableCell, TableRow } from "@/components/ui/table";
import { HOSTED } from "@/lib/build";
import { usd } from "@/lib/money";
import { CHECKED_CONTRACT_URL, LIVE_CHECK_ID, REPO_URL } from "@/lib/proof";
import { contractExplorerUrl, shortAddress } from "@/lib/units";
import type { ContractId } from "@/lib/wire";
import { Failure } from "@/terminal/failure";
import { Fold } from "@/terminal/fold";
import { ExplorerLink } from "@/terminal/links";
import { NextStep } from "@/terminal/next-step";
import { PageHead } from "@/terminal/page-head";
import { Panel, PanelBody, PanelPart } from "@/terminal/panel";
import { LoanPanel } from "./loan/loan";
import { PROOFS } from "./proofs";

/** The proof first, then what the contract leaves to you. Addresses and notes fold away below. */
export default function Contract() {
  const { view, live } = useOwner();
  const { accounts: { current }, asked } = view;
  const loans = live && current && (current.status !== "closed" || current.row.lending.loan);
  const refused = asked.findLast(({ answer }) => answer.kind === "refused");
  return (
    <div className="flex h-full min-h-0 flex-col gap-4 max-lg:gap-2.5 short:gap-3">
      <PageHead
        title={refused ? <>The contract refused <span className="text-line">{usd(refused.amount)}</span></> : `The contract refuses anything over ${usd(ASKED_LIMIT)}`}
        text="A contract on Stellar testnet holds this limit. This page can ask it, and can’t change it."
      >
        <NextStep here="contract" />
      </PageHead>
      <div className="grid min-h-0 gap-4 max-lg:gap-2.5 lg:flex-1 lg:grid-cols-[minmax(0,11fr)_minmax(0,9fr)] short:gap-3">
        <Proof />
        <div className="flex min-w-0 scroll-thin flex-col gap-4 max-lg:gap-2.5 lg:min-h-0 lg:overflow-y-auto short:gap-3">
          {live && <Wallet />}
          {loans && <LoanPanel account={current} />}
          <Panel title="What it can’t do for you" className="shrink-0">
            <PanelBody><Lines sign="−" tone="text-brake" lines={LEFT_TO_YOU} /></PanelBody>
          </Panel>
          <div className="shrink-0 border bg-card">
            <Fold title="What it does do" note="five rules"><Lines sign="+" tone="text-gain" lines={CHECKS} /></Fold>
            <Fold title={live ? "What is real" : "What is real, and what is practice"} note={live ? "testnet" : "the refusal is real"}><RealAndPractice /></Fold>
            <Fold title="Contracts and addresses" note="on the explorer"><Contracts /></Fold>
          </div>
        </div>
      </div>
    </div>
  );
}

/** What it answered on this page, and what was submitted to the public ledger before. The two are not the same thing. */
function Proof() {
  const { asked, ask } = useOwner().view;
  const last = asked.findLast(({ answer }) => answer.kind !== "unavailable");
  const refused = last?.answer.kind === "refused";
  return (
    <Panel title="Proof" className="lg:max-h-full lg:self-start" note={<ExplorerLink href={CHECKED_CONTRACT_URL}>the contract</ExplorerLink>}>
      <div className="min-h-0 flex-1 scroll-thin overflow-y-auto">
        <PanelPart title="Asked from this page" note="nothing submitted" className="bg-popover">
          {last && last.answer.kind !== "unavailable" ? (
            <div className="flex flex-col gap-1">
              <p className="flex items-center gap-2 text-figure">
                {refused ? <BanIcon aria-hidden="true" className="size-5 text-line" /> : <CheckIcon aria-hidden="true" className="size-5 text-gain" />}
                {usd(last.amount)} {refused ? <span className="text-line">refused</span> : <span className="text-gain">allowed</span>}
              </p>
              <p className="text-soft">
                A simulated call. {refused ? "Error #7 OrderTooLarge" : "The size check passed"}, at ledger {last.answer.ledger} in {last.answer.elapsedMs} ms.
              </p>
            </div>
          ) : (
            <p className="text-soft">{ask.kind === "asking" ? "Waiting for Stellar testnet." : "You have not asked it yet. It takes about a second, and needs no wallet."}</p>
          )}
        </PanelPart>
        <PanelPart title="Submitted to testnet" note="on the public ledger">
          <ul className="flex flex-col">
            {PROOFS.map(({ hash, url, title, detail, failed }) => (
              <li key={hash} className="flex flex-col gap-0.5 border-b border-hair py-3 first:pt-1 last:border-0 last:pb-0 short:py-2">
                <span className="flex items-baseline justify-between gap-4">
                  <b className="font-semibold text-pretty">{title}</b>
                  <ExplorerLink href={url}>{hash.slice(0, 8)}</ExplorerLink>
                </span>
                <span className="text-pretty text-soft">{failed && <span className="text-line">Failed on purpose. </span>}{detail}</span>
              </li>
            ))}
          </ul>
        </PanelPart>
      </div>
    </Panel>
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
  ["The clock", false, "It runs at 10\u00d7, so a minute of missed check-ins takes about six seconds."],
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
    <>
      <ul className="flex flex-col">
        {(live ? LIVE : PRACTICE).map(([what, real, text]) => (
          <li key={what} className="grid grid-cols-[5.25rem_minmax(0,1fr)] gap-x-3 border-b border-hair py-2.5 first:pt-0 last:border-0">
            <Badge variant={real ? "real" : "simulated"}>{real ? "Real" : live ? "Test" : "Practice"}</Badge>
            <span>
              <b className="block font-semibold">{what}</b>
              <span className="text-pretty text-soft">{text}</span>
            </span>
          </li>
        ))}
      </ul>
      {!live && <p className="text-xs text-muted-foreground">{HOSTED ? "Reloading clears the practice part." : "Practice lasts until you stop the local agent."}</p>}
    </>
  );
}

function Contracts() {
  const { view, live } = useOwner();
  const { meta, options, accounts: { all } } = view;
  const contract = (name: string, id: ContractId) => ({ name, id, href: contractExplorerUrl(id) as string | null });
  const rows = [
    contract("The one the test asks", LIVE_CHECK_ID),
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
    <>
      <Table>
        <TableBody>
          {rows.map(({ name, id, href }) => (
            <TableRow key={`${name}-${id}`}>
              <TableCell className="px-0 whitespace-normal">{name}</TableCell>
              <TableCell className="px-0 text-right">
                {href ? <ExplorerLink href={href}>{shortAddress(id)}</ExplorerLink> : <span className="text-brake">practice, only here</span>}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <p className="mt-2"><ExplorerLink href={REPO_URL}>Source code</ExplorerLink></p>
    </>
  );
}

const CHECKS = [
  "refuses a trade over your limit, before it happens",
  "refuses a trade with too little money behind it",
  "sends money only to your wallet",
  "lets nobody but you raise a limit or restart it",
  "lets anyone close the account once the agent goes silent",
] as const;

const LEFT_TO_YOU = [
  "It does not measure losses. The agent does, and a fast market can overshoot its brake.",
  "It does not stop a trade inside your limit from losing. All the money behind a trade can go.",
  "Leverage is checked when a trade opens. It can rise after that, as the price moves.",
  "It can\u2019t close an open trade without a fresh price, signed by our price signer. If that is offline, closing has to wait.",
  "A trade can\u2019t be sold in its first 30 seconds, whoever asks.",
  "It runs on testnet and has not been audited.",
] as const;

function Lines({ sign, tone, lines }: { readonly sign: string; readonly tone: string; readonly lines: readonly string[] }) {
  return (
    <ul className="flex flex-col gap-2 short:gap-1.5">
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
          <Button variant="outline" disabled={busy !== null} onClick={() => void store.connectWallet()}>
            {busy === "connect-wallet" && <Spinner data-icon="inline-start" />}
            {owner?.kind === "wallet" ? "Connect another wallet" : "Connect your own"}
          </Button>
          {!needed && (
            <Button variant="outline" disabled={busy !== null} onClick={() => void store.connectDemo()}>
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
