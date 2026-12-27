import { Fragment, useEffect, useMemo, useState } from "react";
import { ChevronRightIcon } from "lucide-react";
import { nameOf } from "@/app/account-words";
import { useOwner } from "@/app/context";
import { historyOf } from "@/app/history";
import { askLine } from "@/app/log-lines";
import { closedAt, restartsOf } from "@/app/history-words";
import { clockTime, dayName } from "@/lib/time";
import { journalOf, partsOf, resultText, resultWords, rowFor, totalsOf, type JournalRow, type ResultPart, type RowKind, type Totals } from "@/app/journal";
import { Button } from "@/components/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { signedUsd, usd } from "@/lib/money";
import { cn } from "@/lib/utils";
import { tokenAmountToNumber } from "@/lib/units";
import type { ContractId, TxRecord } from "@/lib/wire";
import { Failure } from "@/terminal/failure";
import { NextStep } from "@/terminal/next-step";
import { PageHead } from "@/terminal/page-head";
import { Panel, PanelBody, PanelPart } from "@/terminal/panel";
import { Row as Fact, Rows as Facts } from "@/terminal/rows";
import { useTerminal } from "@/terminal/terminal-context";
import { ResultCurve } from "./result-curve";
import { RowDetails } from "./row-details";

type Filter = "all" | RowKind;

const FILTERS: readonly { readonly value: Filter; readonly name: string }[] = [
  { value: "all", name: "All" },
  { value: "trade", name: "Trades" },
  { value: "refusal", name: "Refusals" },
  { value: "mode", name: "Brake" },
  { value: "owner", name: "You" },
  { value: "system", name: "Checks" },
];
const TONES: Readonly<Record<RowKind, string>> = { trade: "text-gain", refusal: "text-muted-foreground", mode: "text-brake", owner: "text-primary", system: "text-muted-foreground" };
const FIRST_ROWS = 60;

/** Everything that happened to one agent, newest first, with what stood behind each line. */
export default function Journal() {
  const { store, view } = useOwner();
  const { state, log, asked, lines, samples, options, accounts: { current, all } } = view;
  const { line, showLine } = useTerminal();
  const [filter, setFilter] = useState<Filter>("all");
  const now = state?.now ?? 0;
  const txs = useMemo(() => state?.txs.filter(({ mandateId }) => mandateId === current?.id) ?? [], [state?.txs, current?.id]);
  // The clock only matters for a trade that is still open, so once a minute is enough.
  const minute = Math.floor(now / 60) * 60;
  const days = useMemo(() => historyOf(log, txs, minute), [log, txs, minute]);
  const rows = useMemo(() => journalOf(days, asked, lines), [days, asked, lines]);
  const totals = totalsOf(log, days, asked, closedAt(txs) !== null);
  const restarts = useMemo(() => restartsOf(txs), [txs]);
  const shown = filter === "all" ? rows : rows.filter(({ kind }) => kind === filter);

  // Someone came for one line. It opens, and after that the page is theirs.
  const [sought] = useState(() => {
    const from = line === null ? undefined : [...lines, ...asked.map(askLine)].find(({ id }) => id === line);
    return from ? (rowFor(rows, from)?.id ?? null) : null;
  });
  useEffect(() => showLine(null), [showLine]);

  const open = current?.row.position ? tokenAmountToNumber(current.row.position.unrealizedPnl) : null;
  const parts = partsOf(current?.result ?? 0, totals, open);
  const words = current ? resultWords(current.result, current.since, totals, parts) : { title: "Nothing to tell yet", text: "Every trade, refusal and change shows up here." };
  const period = current?.since === "earlier start" ? "since an earlier start" : "since the account opened";

  return (
    <div className="flex h-full min-h-0 flex-col gap-4 max-lg:gap-2.5 short:gap-3">
      <PageHead title={words.title} text={words.text}>
        {all.length > 1 && current && (
          <Select
            items={all.map((account) => ({ value: account.id, label: nameOf(account, options) }))}
            value={current.id}
            onValueChange={(id) => id && store.choose(id as ContractId)}
          >
            <SelectTrigger aria-label="Whose journal"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectGroup>
                {all.map((account) => (
                  <SelectItem key={account.id} value={account.id}>
                    {nameOf(account, options)}{account.status === "closed" ? ", closed" : `, ${usd(account.worth)}`}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        )}
        <NextStep here="journal" />
      </PageHead>
      <div className="grid min-h-0 gap-4 max-lg:gap-2.5 lg:flex-1 lg:grid-cols-[minmax(0,1.92fr)_minmax(20rem,1fr)] short:gap-3">
        <Panel
          title={<>What happened <span className="ml-1 text-xs font-normal tracking-normal text-muted-foreground max-xl:hidden">{state && state.clockSpeed > 1 ? "agent clock, " : ""}newest first</span></>}
          className="max-lg:order-2"
          note={
            <ToggleGroup size="xs" spacing={0} aria-label="Show" value={[filter]} onValueChange={([next]) => { if (next) setFilter(next as Filter); }}>
              {FILTERS.map(({ value, name }) => <ToggleGroupItem key={value} value={value}>{name}</ToggleGroupItem>)}
            </ToggleGroup>
          }
        >
          <div className="px-5 empty:hidden"><Failure tasks={["explain"]} /></div>
          {shown.length > 0 ? (
            <Rows key={filter} rows={shown} txs={txs} now={now} sought={filter === "all" ? sought : null} />
          ) : (
            <PanelBody className="flex">
              <Empty>
                <EmptyHeader>
                  <EmptyTitle>{filter === "all" ? "It hasn\u2019t done anything yet." : "Nothing of this kind yet."}</EmptyTitle>
                  <EmptyDescription>
                    {filter === "refusal" ? "Test a $50 order on the Dashboard, and the answer is kept here." : "Every trade, refusal and change shows up here."}
                  </EmptyDescription>
                </EmptyHeader>
              </Empty>
            </PanelBody>
          )}
        </Panel>
        <Panel title="Result" note={period} className="max-lg:order-1">
          <div className="flex h-52 shrink-0 max-lg:h-40 short:h-40"><ResultCurve samples={samples} brakeAt={current?.brakesAt ?? null} restarts={restarts} period={period} /></div>
          <div className="min-h-0 flex-1 scroll-thin overflow-y-auto border-t">
            <PanelPart title="How it adds up"><Sum parts={parts} result={current?.result ?? null} /></PanelPart>
            <PanelPart title="In numbers" className="max-lg:hidden"><Numbers totals={totals} /></PanelPart>
          </div>
        </Panel>
      </div>
    </div>
  );
}

function Sum({ parts, result }: { readonly parts: readonly ResultPart[]; readonly result: number | null }) {
  return (
    <Facts>
      {parts.map(({ name, amount }) => <Fact key={name} name={name}>{signedUsd(amount)}</Fact>)}
      <Fact name={<span className="text-foreground">Result</span>} className="mt-1 border-t pt-1">
        <b className={cn("text-lg", result !== null && result >= 0.005 && "text-gain")}>{result === null ? "\u2014" : signedUsd(result)}</b>
      </Fact>
    </Facts>
  );
}

function Numbers({ totals: { trades, won, refused, looked, lookedHolding } }: { readonly totals: Totals }) {
  const often = (times: number) => times.toLocaleString("en-US");
  return (
    <>
      <Facts>
        <Fact name="Trades finished">{trades}</Fact>
        <Fact name="Of those, made money">{won}</Fact>
        <Fact name="Refused"><span className={refused > 0 ? "text-line" : undefined}>{refused}</span></Fact>
        <Fact name="Looked, and did nothing">{often(looked)}</Fact>
      </Facts>
      <p className="mt-1 text-xs text-pretty text-muted-foreground">
        {looked > 0 && `${often(lookedHolding)} of those looks with a trade open, ${often(looked - lookedHolding)} without. `}A trade’s own result is from the price alone. The fees are counted above.
      </p>
    </>
  );
}

interface RowsProps {
  readonly rows: readonly JournalRow[];
  readonly txs: readonly TxRecord[];
  readonly now: number;
  /** The row someone came for. */
  readonly sought: string | null;
}

function Rows({ rows, txs, now, sought }: RowsProps) {
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set(sought ? [sought] : []));
  const [all, setAll] = useState(() => rows.findIndex(({ id }) => id === sought) >= FIRST_ROWS);
  useEffect(() => {
    if (sought) document.getElementById(`row-${sought}`)?.scrollIntoView({ block: "center" });
  }, [sought]);
  const shown = all ? rows : rows.slice(0, FIRST_ROWS);
  const toggle = (id: string) => setOpened((before) => new Set(before.has(id) ? [...before].filter((other) => other !== id) : [...before, id]));
  let day = "";
  return (
    <div className="min-h-0 flex-1 scroll-thin overflow-y-auto">
      <Table className="max-lg:block max-lg:[&_tbody]:block">
        <TableHeader className="sticky top-0 z-10 bg-card max-lg:hidden">
          <TableRow>
            <TableHead className="w-24 pl-5">Time</TableHead>
            <TableHead className="w-24">Kind</TableHead>
            <TableHead>What</TableHead>
            <TableHead className="text-right">Size</TableHead>
            <TableHead className="text-right max-xl:hidden">Price</TableHead>
            <TableHead className="text-right">Result</TableHead>
            <TableHead className="w-8"><span className="sr-only">more</span></TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {shown.map((row) => {
            const name = dayName(row.at, now);
            const starts = name !== day && (day !== "" || name !== "Today");
            day = name;
            return (
              <Fragment key={row.id}>
                {starts && (
                  <TableRow>
                    <TableCell colSpan={7} className="bg-secondary text-xs text-muted-foreground">{name}</TableCell>
                  </TableRow>
                )}
                <Row row={row} open={opened.has(row.id)} onToggle={() => toggle(row.id)} />
                {opened.has(row.id) && (
                  <TableRow id={`more-${row.id}`} className="bg-muted">
                    <TableCell colSpan={7} className="py-3 max-lg:block whitespace-normal lg:pl-32"><RowDetails row={row} txs={txs} /></TableCell>
                  </TableRow>
                )}
              </Fragment>
            );
          })}
        </TableBody>
      </Table>
      {shown.length < rows.length && (
        <Button variant="link" className="m-2" onClick={() => setAll(true)}>Show the other {rows.length - shown.length}</Button>
      )}
    </div>
  );
}

interface FoldProps {
  readonly id: string;
  readonly open: boolean;
  readonly name: string;
  readonly onToggle: () => void;
}

function Fold({ id, open, name, onToggle }: FoldProps) {
  return (
    <Button
      variant="ghost"
      size="icon-xs"
      aria-expanded={open}
      aria-controls={open ? `more-${id}` : undefined}
      aria-label={`${open ? "Close" : "Open"}: ${name}`}
      onClick={(event) => {
        event.stopPropagation();
        onToggle();
      }}
    >
      <ChevronRightIcon className={cn(open && "rotate-90")} />
    </Button>
  );
}

function Row({ row, open, onToggle }: { readonly row: JournalRow; readonly open: boolean; readonly onToggle: () => void }) {
  const fast = (useOwner().view.state?.clockSpeed ?? 1) > 1;
  const { id, at, kind, tag, what, size, price, result, refused } = row;
  return (
    <TableRow id={`row-${id}`} className="cursor-pointer py-2 hover:bg-muted/60 max-lg:grid max-lg:grid-cols-[auto_1fr_auto] max-lg:items-start max-lg:py-1.5" onClick={onToggle}>
      <TableCell className="text-xs text-muted-foreground lg:pl-5 max-lg:pr-0 max-lg:pb-0">{clockTime(at, fast)}</TableCell>
      <TableCell className={cn("text-xs font-semibold max-lg:pb-0", refused ? "text-line" : TONES[kind])}>{tag}</TableCell>
      <TableCell className={cn("w-full text-pretty whitespace-normal max-lg:order-1 max-lg:col-span-full max-lg:py-0.5", refused && "text-line")}>{what}</TableCell>
      <TableCell className="text-right max-lg:hidden">{size}</TableCell>
      <TableCell className="text-right text-muted-foreground max-xl:hidden">{price}</TableCell>
      <TableCell className={cn("text-right font-bold max-lg:hidden", result !== null && result >= 0.005 && "text-gain")}>
        {row.open ? <span className="font-normal text-held">open</span> : resultText(result)}
      </TableCell>
      <TableCell className="pl-0 text-right max-lg:py-0.5">
        <span className="mr-2 font-bold lg:hidden">{row.open ? <span className="font-normal text-held">open</span> : resultText(result) || size}</span>
        <Fold id={id} open={open} name={what} onToggle={onToggle} />
      </TableCell>
    </TableRow>
  );
}
