import type { StrategyRow } from "@/lib/wire";
import { Block } from "./block";
import { IdleMoney } from "./idle-money";
import type { LendingPartProps } from "./lending-parts";
import { NewLoan, OpenLoan } from "./loan";
import { AdoptLoan, Refinance } from "./move-loan";
import type { ConsoleActions } from "./use-actions";

interface LendingTabProps {
  readonly actions: ConsoleActions;
  readonly account: StrategyRow;
  readonly owner: string | null;
}

export function LendingTab({ actions, account, owner }: LendingTabProps) {
  const { lending } = account;
  if (!lending.enabled) {
    return (
      <Block title="Lending is off">
        <p>This account’s rules leave out the lending pools. Create one with lending allowed under Rules.</p>
      </Block>
    );
  }
  const part: LendingPartProps = { actions, account, owner, lending, busy: actions.busy !== null };
  return (
    <>
      <IdleMoney {...part} />
      {lending.loan ? (
        <>
          <OpenLoan {...part} loan={lending.loan} />
          <Refinance {...part} />
        </>
      ) : (
        <>
          <NewLoan {...part} />
          <AdoptLoan {...part} />
        </>
      )}
    </>
  );
}
