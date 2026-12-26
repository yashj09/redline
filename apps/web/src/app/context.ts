import { createContext, use } from "react";
import type { Account } from "./account";
import type { OwnerStore, OwnerView } from "./owner-store";

export interface Owner {
  readonly store: OwnerStore;
  readonly view: OwnerView;
  readonly live: boolean;
  /** Dollars in the owner's wallet, when known. */
  readonly wallet: number | null;
}

export const OwnerContext = createContext<Owner | null>(null);

export function useOwner(): Owner {
  const owner = use(OwnerContext);
  if (!owner) throw new Error("This belongs inside the owner's app");
  return owner;
}

export function useCurrent(): Account {
  const { current } = useOwner().view.accounts;
  if (!current) throw new Error("This screen needs an agent");
  return current;
}
