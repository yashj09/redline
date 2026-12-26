import { Field, FieldLabel } from "@/components/ui/field";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { formatSignedUsdc, formatUsdc, shortAddress, type ContractId, type StrategyOption, type StrategyRow } from "@/lib/wire";
import { Fact } from "./block";
import { accountState, agentState } from "./words";

interface AccountStripProps {
  readonly accounts: readonly StrategyRow[];
  readonly account: StrategyRow;
  readonly options: readonly StrategyOption[];
  readonly onSelect: (mandateId: ContractId) => void;
}

/** The account every tab below works on. */
export function AccountStrip({ accounts, account, options, onSelect }: AccountStripProps) {
  const nameOf = ({ mandateId, strategyKind }: StrategyRow) =>
    `${shortAddress(mandateId)}, ${options.find(({ id }) => id === strategyKind)?.name ?? strategyKind}`;
  const closed = account.lifecycle === "Unwound";

  return (
    <section
      aria-label="Current account"
      className="grid grid-cols-2 gap-x-8 gap-y-5 border-t-8 border-foreground py-6 sm:grid-cols-4 lg:grid-cols-[minmax(0,20rem)_repeat(4,minmax(0,1fr))]"
    >
      <Field className="col-span-full lg:col-span-1">
        <FieldLabel htmlFor="account">Account {accounts.length > 1 && `(${accounts.length})`}</FieldLabel>
        <Select
          items={accounts.map((row) => ({ value: row.mandateId as string, label: nameOf(row) }))}
          value={account.mandateId as string}
          onValueChange={(next) => next && onSelect(next as ContractId)}
        >
          <SelectTrigger id="account" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent align="start" alignItemWithTrigger={false}>
            <SelectGroup>
              {accounts.map((row) => (
                <SelectItem key={row.mandateId} value={row.mandateId} label={nameOf(row)}>
                  <span className="flex flex-col">
                    {nameOf(row)}
                    <span className="text-sm text-muted-foreground">{accountState(row)}</span>
                  </span>
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      </Field>
      <dl className="contents">
        <Fact label="Worth">{closed ? "Paid out" : formatUsdc(account.equity)}</Fact>
        <Fact label="Result">{formatSignedUsdc(account.pnl)}</Fact>
        <Fact label="State">{accountState(account)}</Fact>
        <Fact label="Agent">{agentState(account)}</Fact>
      </dl>
    </section>
  );
}
