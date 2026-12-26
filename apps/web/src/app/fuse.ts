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

/** How much of the silence the contract allows is left, from 1 down to 0. */
export function fuseLeft(account: Account, clockSpeed: number, now: number): number {
  if (account.status === "closed" || account.status === "ended" || account.row.unwindable) return 0;
  const { at } = lastCheckIn(account, clockSpeed, now);
  return Math.max(0, Math.min(1, 1 - ((now - at) * clockSpeed) / (account.silenceAllowed * 1_000)));
}

/** Live only, where the Agent's clock is the owner's clock. */
export function nextCheckIn(account: Account, now: number): string {
  const { at } = lastCheckIn(account, 1, now);
  const seconds = Math.ceil(account.checkInEvery - (now - at) / 1_000);
  return seconds > 0 ? `Checks in again in ${seconds} s` : "Checking in now";
}
