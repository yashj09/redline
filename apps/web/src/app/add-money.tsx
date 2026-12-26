import { useState } from "react";
import { useCurrent, useOwner } from "./context";
import { Failure, GoButton, RouteLink } from "./parts";
import { go } from "./route";
import { NEW_DRAFT } from "./rules";
import { MoneyScreen } from "./setup/money-screen";
import { usd } from "@/stage/money";

export function AddMoney() {
  const { store, view, wallet } = useOwner();
  const { limit, worth, row } = useCurrent();
  const [chosen, setChosen] = useState<number | null>(null);
  const amount = chosen ?? Math.min(NEW_DRAFT.deposit, wallet ?? NEW_DRAFT.deposit);

  const add = async () => {
    if (await store.add(amount)) go("home");
  };
  return (
    <MoneyScreen
      title="Put more money in."
      limit={limit}
      leverage={row.limits.maxLeverageBps / 10_000}
      worth={worth}
      amount={amount}
      onAmount={setChosen}
      step={`It has ${usd(worth)} now.`}
      notice={<Failure view={view} tasks={["add"]} />}
      actions={(ready) => (
        <>
          <GoButton disabled={!ready || amount <= 0 || view.busy !== null} running={view.busy === "add"} onClick={() => void add()}>
            {amount > 0 ? `Put in ${usd(amount)}` : "Pick an amount"}
          </GoButton>
          <RouteLink to="home">Cancel</RouteLink>
        </>
      )}
    />
  );
}
