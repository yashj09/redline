import type { Task } from "../app/owner-view";
import type { Tab } from "../app/route";
import type { WindowName } from "./terminal-context";

const WINDOW_TASKS: Partial<Readonly<Record<WindowName, Task>>> = {
  withdraw: "take", limit: "save", add: "add", stop: "stop", close: "passer-by",
};
/** Tasks a tab starts by itself, and shows the failure of next to the button. */
const TAB_TASKS: Partial<Readonly<Record<Tab, readonly Task[]>>> = {
  strategy: ["save", "setup", "connect-demo", "connect-wallet"],
  journal: ["explain"],
  contract: ["connect-demo", "connect-wallet", "recall", "open-loan", "close-loan", "adopt-loan", "refinance"],
};

/** The one action a window is there for. */
export const taskIn = (window: WindowName): Task | null => WINDOW_TASKS[window] ?? null;

/** While its action runs, a window stays: it is the only place that says how far that is. */
export const holds = (window: WindowName, busy: Task | null): boolean => busy !== null && taskIn(window) === busy;

/** A failure belongs next to what the owner pressed. Once that is out of sight, the top of the page tells it. */
export const failsAtTop = (task: Task, { tab, open }: { readonly tab: Tab; readonly open: WindowName | null }): boolean =>
  !(open && taskIn(open) === task) && !TAB_TASKS[tab]?.includes(task);
