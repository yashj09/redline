import type { AgentEvents } from "@/lib/transport";

export type { AgentEvents } from "@/lib/transport";

const EVENTS = ["state", "tick", "decision", "explanation", "tx"] as const;

/** The engine is most of the site's code, so it loads by itself and the page paints without it. */
let loading: Promise<typeof import("./paper-agent")> | null = null;
/** The fallback is for a page that opens in a hidden tab, where nothing is painted. */
const painted = new Promise<void>((done) => {
  requestAnimationFrame(() => setTimeout(done));
  setTimeout(done, 500);
});
const paperAgent = async () => {
  loading ??= painted.then(() => import("./paper-agent"));
  try {
    return (await loading).agent;
  } catch (error) {
    loading = null;
    throw error;
  }
};

export async function agentFetch(path: string, init?: RequestInit): Promise<Response> {
  return (await paperAgent()).fetch(path, init);
}

/** The engine's events, for someone who starts to listen before the engine is there. */
class LateEvents extends EventTarget implements AgentEvents {
  onopen: ((ev: Event) => unknown) | null = null;
  onerror: ((ev: Event) => unknown) | null = null;
  private source: AgentEvents | null = null;
  private closed = false;

  constructor() {
    super();
    paperAgent().then(
      (agent) => {
        if (this.closed) return;
        const source = agent.openEvents();
        source.onopen = (event) => this.onopen?.(event);
        source.onerror = (event) => this.onerror?.(event);
        for (const name of EVENTS) {
          source.addEventListener(name, (event) =>
            this.dispatchEvent(new MessageEvent(name, { data: (event as MessageEvent<string>).data })));
        }
        this.source = source;
      },
      () => this.onerror?.(new Event("error")),
    );
  }

  close(): void {
    this.closed = true;
    this.source?.close();
  }
}

export const openAgentEvents = (): AgentEvents => new LateEvents();
