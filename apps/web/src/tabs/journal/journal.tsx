import { Fragment, useMemo, useState } from "react";
import { ChevronRightIcon } from "lucide-react";
import { nameOf } from "@/app/account-words";
import { useOwner } from "@/app/context";
import { historyOf } from "@/app/history";
import { closedAt, restartsOf } from "@/app/history-words";
import { clockTime, dayName } from "@/lib/time";
import { journalOf, resultText, totalsOf, type JournalRow, type RowKind, type Totals } from "@/app/journal";
import { Button } from "@/components/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { signedUsd, usd } from "@/lib/money";
import { cn } from "@/lib/utils";
import type { ContractId, TxRecord } from "@/lib/wire";
import { Failure } from "@/terminal/failure";
import { Panel, PanelBody } from "@/terminal/panel";
import { ResultCurve } from "./result-curve";
import { RowDetails } from "./row-details";

type Filter = "all" | RowKind;

const FILTERS: readonly { readonly value: Filter; readonly name: string }[] = [
  { value: "all", name: "All" },
  { value: "trade", name: "Trades" },
  { value: "refusal", name: "Refusals" },
  { value: "mode", name: "Modes" },
  { value: "owner", name: "You" },
];
const TONES: Readonly<Record<RowKind, string>> = { trade: "text-gain", refusal: "text-muted-foreground", mode: "text-brake", owner: "text-primary" };
const FIRST_ROWS = 60;

/** Everything that happened to one agent, newest first, with what stood behind each line. */
export default function Journal() {
  const { store, view } = useOwner();
  const { state, log, asked, samples, options, accounts: { current, all } } = view;
  const [filter, setFilter] = useState<Filter>("all");
  const now = state?.now ?? 0;
  const txs = useMemo(() => state?.txs.filter(({ mandateId }) => mandateId === current?.id) ?? [], [state?.txs, current?.id]);
  // The clock only matters for a trade that is still open, so once a minute is enough.
  const minute = Math.floor(now / 60) * 60;
  const days = useMemo(() => historyOf(log, txs, minute), [log, txs, minute]);
  const rows = useMemo(() => journalOf(days, asked), [days, asked]);
  const totals = totalsOf(log, days, asked, closedAt(txs) !== null);
  const restarts = useMemo(() => restartsOf(txs), [txs]);
  const period = current?.since === "earlier start" ? "since an earlier start" : "since the account opened";
  const shown = filter === "all" ? rows : rows.filter(({ kind }) => kind === filter);

  return (
    <div className="grid h-full min-h-0 gap-2.5 md:grid-cols-[minmax(0,1fr)_300px] xl:grid-cols-[minmax(0,1fr)_clamp(396px,32.5vw,520px)]">
      <Panel
        title="Journal"
        className="max-md:order-2"
        note={
          <ToggleGroup size="xs" spacing={0} aria-label="Show" value={[filter]} onValueChange={([next]) => { if (next) setFilter(next as Filter); }}>
            {FILTERS.map(({ value, name }) => <ToggleGroupItem key={value} value={value}>{name}</ToggleGroupItem>)}
          </ToggleGroup>
        }
      >
        <div className="px-3.5 empty:hidden"><Failure tasks={["explain"]} /></div>
        {shown.length > 0 ? (
          <Rows key={filter} rows={shown} txs={txs} now={now} quiet={filter === "all" ? totals : null} />
        ) : (
          <PanelBody className="flex">
            <Empty>
              <EmptyHeader>
                <EmptyTitle>{filter === "all" ? "It hasn\u2019t done anything yet." : "Nothing of this kind yet."}</EmptyTitle>
                <EmptyDescription>
                  {filter === "refusal" ? "Break the limit on the Dashboard, and the answer is kept here." : "Every trade, refusal and change shows up here."}
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          </PanelBody>
        )}
      </Panel>
      <div className="flex min-h-0 flex-col gap-2.5 max-md:contents">
        <Panel title="Result" note={period} className="h-64 shrink-0 max-md:order-1">
          <div className="flex min-h-0 flex-1"><ResultCurve samples={samples} brakeAt={current?.brakesAt ?? null} restarts={restarts} period={period} /></div>
        </Panel>
        <Panel title="In numbers" note={state && state.clockSpeed > 1 ? "times are the agent\u2019s clock" : undefined} className="max-md:order-3 md:flex-1">
          <PanelBody className="flex scroll-thin flex-col gap-3 overflow-y-auto">
            {all.length > 1 && current && (
              <Select
                items={all.map((account) => ({ value: account.id, label: nameOf(account, options) }))}
                value={current.id}
                onValueChange={(id) => id && store.choose(id as ContractId)}
              >
                <SelectTrigger aria-label="Whose journal" className="w-full"><SelectValue /></SelectTrigger>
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
            <div className="shrink-0"><Numbers totals={totals} result={current?.result ?? null} period={period} /></div>
            <p className="text-pretty text-muted-foreground">
              A trade’s result is from the price alone. Each order also pays a $0.01 fee, which the result above counts.
            </p>
          </PanelBody>
        </Panel>
      </div>
    </div>
  );
}

function Numbers({ totals: { trades, won, made, refused, looked }, result, period }: { readonly totals: Totals; readonly result: number | null; readonly period: string }) {
  const lines: readonly (readonly [string, React.ReactNode])[] = [
    [`Result ${period}`, result === null ? "\u2014" : signedUsd(result)],
    ["Trades finished", trades],
    ["Of those, made money", won],
    ["Made by trades", made === null ? "\u2014" : signedUsd(made)],
    ["Refused", <span className={refused > 0 ? "text-line" : undefined}>{refused}</span>],
    ["Looked, and did nothing", looked.toLocaleString("en-US")],
  ];
  return (
    <Table>
      <TableBody>
        {lines.map(([name, value]) => (
          <TableRow key={name} className="border-0">
            <TableCell className="px-0 py-0.75 text-muted-foreground">{name}</TableCell>
            <TableCell className="px-0 py-0.75 text-right font-bold">{value}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

interface RowsProps {
  readonly rows: readonly JournalRow[];
  readonly txs: readonly TxRecord[];
  readonly now: number;
  readonly quiet: Totals | null;
}

function Rows({ rows, txs, now, quiet }: RowsProps) {
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());
  const [all, setAll] = useState(false);
  const shown = all ? rows : rows.slice(0, FIRST_ROWS);
  const toggle = (id: string) => setOpened((before) => new Set(before.has(id) ? [...before].filter((other) => other !== id) : [...before, id]));
  let day = "";
  return (
    <div className="min-h-0 flex-1 scroll-thin overflow-y-auto">
      <Table className="max-md:block max-md:[&_tbody]:block">
        <TableHeader className="sticky top-0 z-10 bg-card max-md:hidden">
          <TableRow>
            <TableHead className="w-24">time</TableHead>
            <TableHead className="w-24">kind</TableHead>
            <TableHead>what happened</TableHead>
            <TableHead className="text-right">size</TableHead>
            <TableHead className="text-right max-xl:hidden">price</TableHead>
            <TableHead className="text-right">result</TableHead>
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
                    <TableCell colSpan={7} className="py-3 max-md:block whitespace-normal md:pl-27.5"><RowDetails row={row} txs={txs} /></TableCell>
                  </TableRow>
                )}
              </Fragment>
            );
          })}
          {quiet && quiet.looked > 0 && (
            <Quiet totals={quiet} open={opened.has("quiet")} onToggle={() => toggle("quiet")} />
          )}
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
    <TableRow className="cursor-pointer hover:bg-muted/60 max-md:grid max-md:grid-cols-[auto_1fr_auto] max-md:items-start max-md:py-1.5" onClick={onToggle}>
      <TableCell className="text-faint max-md:pr-0 max-md:pb-0">{clockTime(at, fast)}</TableCell>
      <TableCell className={cn("max-md:pb-0", refused ? "font-bold text-line" : TONES[kind])}>{tag}</TableCell>
      <TableCell className={cn("w-full text-pretty whitespace-normal max-md:order-1 max-md:col-span-full max-md:py-0.5", refused && "text-line")}>{what}</TableCell>
      <TableCell className="text-right max-md:hidden">{size}</TableCell>
      <TableCell className="text-right text-muted-foreground max-xl:hidden">{price}</TableCell>
      <TableCell className={cn("text-right font-bold max-md:hidden", result !== null && result >= 0.005 && "text-gain")}>
        {row.open ? <span className="font-normal text-title">open</span> : resultText(result)}
      </TableCell>
      <TableCell className="pl-0 text-right max-md:py-0.5">
        <span className="mr-2 font-bold md:hidden">{row.open ? <span className="font-normal text-title">open</span> : resultText(result) || size}</span>
        <Fold id={id} open={open} name={what} onToggle={onToggle} />
      </TableCell>
    </TableRow>
  );
}

/** The many looks that led to nothing, in one line. */
function Quiet({ totals: { looked, lookedHolding }, open, onToggle }: { readonly totals: Totals; readonly open: boolean; readonly onToggle: () => void }) {
  const flat = looked - lookedHolding;
  const name = `Looked and did nothing, ${looked.toLocaleString("en-US")} times.`;
  return (
    <TableRow id="more-quiet" className="cursor-pointer max-md:flex max-md:justify-between text-muted-foreground hover:bg-muted/60" onClick={onToggle}>
      <TableCell className="max-md:hidden">all day</TableCell>
      <TableCell className="max-md:hidden">HOLD</TableCell>
      <TableCell className="whitespace-normal">
        {name}
        {open && (
          <span className="mt-1 block">
            {lookedHolding > 0 && `${lookedHolding.toLocaleString("en-US")} with a trade open, and no reason to sell. `}
            {flat > 0 && `${flat.toLocaleString("en-US")} with nothing open, and no reason to buy.`}
          </span>
        )}
      </TableCell>
      <TableCell className="max-md:hidden" />
      <TableCell className="max-xl:hidden" />
      <TableCell className="max-md:hidden" />
      <TableCell className="pl-0 text-right align-top"><Fold id="quiet" open={open} name={name} onToggle={onToggle} /></TableCell>
    </TableRow>
  );
}
