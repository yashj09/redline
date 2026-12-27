import { closingReceipt } from "@/app/closing";
import { useOwner } from "@/app/context";
import { ReceiptLines } from "./receipt-lines";

/** What closing the account on screen would pay, as it stands now. */
export function ClosingEvidence() {
  const { current } = useOwner().view.accounts;
  return current && <ReceiptLines {...closingReceipt(current)} />;
}
