import { Buffer } from "buffer";

const scope = globalThis as unknown as Record<string, unknown>;
scope.Buffer ??= Buffer;
scope.process ??= { env: {} };

// Core keeps `fetch` in class fields. Browsers throw "Illegal invocation" when it is called on another object.
globalThis.fetch = globalThis.fetch.bind(globalThis);
