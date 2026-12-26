export interface AgentEvents extends EventTarget {
  onopen: ((ev: Event) => unknown) | null;
  onerror: ((ev: Event) => unknown) | null;
  close(): void;
}

export function agentFetch(path: string, init?: RequestInit): Promise<Response> {
  return fetch(path, init);
}

export function openAgentEvents(): AgentEvents {
  return new EventSource("/api/events");
}
