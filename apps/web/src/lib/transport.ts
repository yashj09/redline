export interface AgentEvents extends EventTarget {
  onopen: ((ev: Event) => unknown) | null;
  onerror: ((ev: Event) => unknown) | null;
  close(): void;
}

/** True only in the hosted build, which swaps this module for `src/hosted/transport.ts`. */
export const HOSTED: boolean = false;

export function agentFetch(path: string, init?: RequestInit): Promise<Response> {
  return fetch(path, init);
}

export function openAgentEvents(): AgentEvents {
  return new EventSource("/api/events");
}
