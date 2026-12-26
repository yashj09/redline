import type { ContractId } from "../lib/wire";

const KEY = "redline.agent";

/** The agent this tab showed last. A browser can refuse storage, and then a reload forgets it. */
export function lastAgent(): ContractId | null {
  try {
    return sessionStorage.getItem(KEY) as ContractId | null;
  } catch {
    return null;
  }
}

export function keepAgent(id: ContractId): void {
  try {
    sessionStorage.setItem(KEY, id);
  } catch {
    // It is still chosen until the page reloads.
  }
}
