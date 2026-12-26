import type { ContractId } from "../lib/wire";
import { NEW_DRAFT, type Draft } from "./rules";

const AGENT = "redline.agent";
const DRAFT = "redline.draft";

/** What this tab remembers across a reload. A browser can refuse storage, and then a reload forgets it. */
function read(key: string): string | null {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string): void {
  try {
    sessionStorage.setItem(key, value);
  } catch {
    // The page still has it until it reloads.
  }
}

/** The agent this tab showed last. */
export const lastAgent = (): ContractId | null => read(AGENT) as ContractId | null;
export const keepAgent = (id: ContractId): void => write(AGENT, id);

export const keepDraft = (draft: Draft): void => write(DRAFT, JSON.stringify(draft));

/** The setup this tab was in the middle of, or the usual one. */
export function lastDraft(): Draft {
  try {
    const kept = JSON.parse(read(DRAFT) ?? "null") as Partial<Record<string, unknown>> | null;
    if (!kept) return NEW_DRAFT;
    const usable = Object.entries(NEW_DRAFT).filter(([name, usual]) => typeof kept[name] === typeof usual);
    return { ...NEW_DRAFT, ...Object.fromEntries(usable.map(([name]) => [name, kept[name]])) };
  } catch {
    return NEW_DRAFT;
  }
}
