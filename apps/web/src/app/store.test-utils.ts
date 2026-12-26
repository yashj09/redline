import { stringifyWithBigInt } from "@redline/core";
import { vi, type Mock } from "vitest";
import type { Practice } from "../../../agent/src/practice.test-utils.js";
import { handleApiRequest } from "../../../agent/src/router.js";

export interface MockTransport {
  readonly agentFetch: Mock<(path: string, init?: RequestInit) => Promise<Response>>;
  readonly openAgentEvents: Mock;
}

/** The next request of this kind, or to this path, fails. */
export interface Fault {
  readonly kind: string;
  readonly when: "before" | "after";
  readonly error: string;
}

/** Puts the page's transport in front of a real Agent on fake time, the way the hosted site has it. */
export function connect(transport: MockTransport, practice: Practice) {
  const page = { sent: [] as string[], fault: null as Fault | null };
  const kept = new Map<string, string>();
  vi.stubGlobal("sessionStorage", {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => kept.set(key, value),
  });
  transport.agentFetch.mockImplementation(async (path, init) => {
    const url = new URL(path, "http://agent.invalid");
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
    const kind = String(body.kind ?? "");
    if (kind) page.sent.push(kind);
    const fault = page.fault?.kind === (kind || url.pathname) ? page.fault : null;
    if (fault) page.fault = null;
    if (fault?.when === "before") return Response.json({ error: fault.error }, { status: 409 });
    const { status, body: reply } = await handleApiRequest(practice.engine, {
      method: init?.method ?? "GET", path: url.pathname, query: url.searchParams, readBody: async () => body,
    });
    if (fault) throw new TypeError(fault.error);
    return new Response(stringifyWithBigInt(reply), { status });
  });
  transport.openAgentEvents.mockImplementation(() => {
    const events = new EventTarget();
    practice.engine.subscribe(({ event, data }) =>
      events.dispatchEvent(new MessageEvent(event, { data: stringifyWithBigInt(data) })));
    return events;
  });
  return page;
}
