import type { ContractId } from "../lib/wire";
import type { Account } from "./account";

const LEDGER_MS = 5_000;

interface Seen {
  readonly ledger: number;
  /** Page time of that check-in. */
  readonly at: number;
}

const seen = new Map<ContractId, Seen>();

function lastCheckIn({ id, row }: Account, clockSpeed: number, now: number): Seen {
  const { lastLedger, currentLedger } = row.heartbeat;
  const known = seen.get(id);
  if (known?.ledger === lastLedger) return known;
  const fresh = { ledger: lastLedger, at: now - (Math.max(0, currentLedger - lastLedger) * LEDGER_MS) / clockSpeed };
  seen.set(id, fresh);
  return fresh;
}

/** Agent seconds of silence the contract still allows. */
export function fuseSeconds(account: Account, clockSpeed: number, now: number): number {
  if (account.status === "closed" || account.status === "ended" || account.row.unwindable) return 0;
  const silent = ((now - lastCheckIn(account, clockSpeed, now).at) * clockSpeed) / 1_000;
  return Math.max(0, Math.min(account.silenceAllowed, account.silenceAllowed - silent));
}
