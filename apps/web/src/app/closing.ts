import { signedUsd, usd } from "../lib/money";
import type { Account } from "./account";
import { cents } from "./rules";
import type { Receipt } from "./status";
import { cashIn, offer } from "./taking";

/** What closing the account now would pay to whom. */
export function closingReceipt(account: Account): Receipt {
  const { fee, inMarket, row, status } = account;
  const cash = cashIn(account);
  if (status === "ended") {
    return {
      kind: "receipt",
      lines: inMarket > 0 ? [["In a trade, sold first", usd(inMarket)]] : [],
      total: { name: "Still in the account", amount: usd(cash), tone: "brake" },
    };
  }
  // The contract settles a loan before it pays anyone else.
  const kept = row.lending.loan ? offer(account, "all").amount : cash;
  return {
    kind: "receipt",
    lines: [
      ["Account before closing", usd(cash)],
      ...(kept < cash ? [["Goes to the loan first", signedUsd(kept - cash)] as const] : []),
      ["Passer-by\u2019s fee", signedUsd(-Math.min(fee, kept))],
    ],
    total: { name: "To your wallet", amount: `${inMarket > 0 ? "about " : ""}${usd(Math.max(0, cents(kept - fee)))}`, tone: "gain" },
  };
}
