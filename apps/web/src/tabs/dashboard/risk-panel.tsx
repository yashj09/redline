import type { Account } from "@/app/account";
import { useOwner } from "@/app/context";
import { fuseSeconds } from "@/app/fuse";
import { Progress } from "@/components/ui/progress";
import { Table, TableBody, TableCell, TableRow } from "@/components/ui/table";
import { shortUsd, usd } from "@/lib/money";
import { cn } from "@/lib/utils";
import { Panel } from "@/terminal/panel";
import { useNow } from "@/terminal/use-store";

interface Row {
  readonly name: string;
  readonly share: number;
  readonly value: string;
  readonly by: "contract" | "agent";
}

const times = (leverage: number): string => `${leverage.toFixed(1).replace(/\.0$/, "")}x`;

function rowsFor(account: Account | null, speed: number, now: number): readonly Row[] {
  if (!account) {
    return (["Position", "Leverage", "Check-in", "Loss"] as const).map((name) => ({
      name, share: 0, value: "\u2014", by: name === "Loss" ? "agent" : "contract",
    }));
  }
  const { inMarket, limit, row, silenceAllowed, lost, brakeSetAt, status } = account;
  const [leverage, most] = [row.usage.leverageBps / 10_000, row.limits.maxLeverageBps / 10_000];
  const left = fuseSeconds(account, speed, now);
  const checkIn =
    status === "closed" ? "closed" : left > 0 ? `${Math.ceil(left)} s left` : "anyone can close";
  return [
    { name: "Position", share: inMarket / limit, value: `${usd(inMarket)} / ${shortUsd(limit)}`, by: "contract" },
    { name: "Leverage", share: leverage / most, value: `${times(leverage)} / ${times(most)}`, by: "contract" },
    { name: "Check-in", share: left / silenceAllowed, value: checkIn, by: "contract" },
    { name: "Loss", share: lost / brakeSetAt, value: `${usd(lost)} / ${usd(brakeSetAt)}`, by: "agent" },
  ];
}

/** How much of each rule is used, and who stops it at the end. */
export function RiskPanel() {
  const { view } = useOwner();
  const now = useNow(200);
  const rows = rowsFor(view.accounts.current, view.state?.clockSpeed ?? 1, now);
  return (
    <Panel area="risk" title="Risk" note="who stops it">
      <Table className="my-1.5">
        <TableBody>
          {rows.map(({ name, share, value, by }) => (
            <TableRow key={name} className="border-0">
              <TableCell className="py-1 pr-0">{name}</TableCell>
              <TableCell className="w-full py-1 pr-0 pl-4 max-sm:pl-3">
                <Progress
                  variant={by}
                  size="row"
                  aria-label={`${name}, share used`}
                  value={Math.round(Math.min(1, Math.max(0, share)) * 1_000) / 10}
                  className="max-w-28 min-w-8"
                />
              </TableCell>
              <TableCell className="py-1 pr-0 pl-2 text-right">{value}</TableCell>
              <TableCell className={cn("py-1 text-right text-xs tracking-[0.05em] max-sm:pl-2.5 max-sm:tracking-normal", by === "agent" ? "text-brake" : "text-line")}>
                {by.toUpperCase()}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Panel>
  );
}
