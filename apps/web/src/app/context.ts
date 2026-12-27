import { createContext, use } from "react";
import type { OwnerStore } from "./owner-store";
import type { OwnerView } from "./owner-view";
import type { StatusReader } from "./status";

export interface Owner {
  readonly store: OwnerStore;
  readonly view: OwnerView;
  /** Puts what is going on into words. */
  readonly read: StatusReader;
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
