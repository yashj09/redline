import { stringifyWithBigInt } from "@redline/core";
import type { AgentEngine } from "@redline/agent/engine";
import { handleApiRequest, parseJsonObject } from "@redline/agent/router";
import type { AgentEvents } from "@/lib/transport";

class InPageEvents extends EventTarget implements AgentEvents {
  onopen: ((ev: Event) => unknown) | null = null;
  onerror: ((ev: Event) => unknown) | null = null;
  private unsubscribe: (() => void) | null = null;
  private closed = false;

  constructor(ready: Promise<AgentEngine>) {
    super();
    ready.then(
      (engine) => {
        if (this.closed) return;
        this.onopen?.(new Event("open"));
        this.send("state", engine.getState());
        this.unsubscribe = engine.subscribe((ev) => this.send(ev.event, ev.data));
      },
      () => this.onerror?.(new Event("error")),
    );
  }

  private send(event: string, data: unknown): void {
    this.dispatchEvent(new MessageEvent(event, { data: stringifyWithBigInt(data) }));
  }

  close(): void {
    this.closed = true;
    this.unsubscribe?.();
    this.unsubscribe = null;
  }
}

/** Serves the Agent API from an engine in this page, with no server behind it. */
export function createInPageAgent(ready: Promise<AgentEngine>) {
  return {
    async fetch(path: string, init: RequestInit = {}): Promise<Response> {
      const engine = await ready;
      const url = new URL(path, "http://in-page.invalid");
      const { status, body } = await handleApiRequest(engine, {
        method: init.method ?? "GET",
        path: url.pathname,
        query: url.searchParams,
        readBody: async () => {
          const raw = typeof init.body === "string" ? init.body.trim() : "";
          return raw ? parseJsonObject(raw) : {};
        },
      });
      return new Response(stringifyWithBigInt(body), {
        status,
        headers: { "content-type": "application/json; charset=utf-8" },
      });
    },
    openEvents: (): AgentEvents => new InPageEvents(ready),
  };
}
