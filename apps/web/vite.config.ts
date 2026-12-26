import path from "node:path";
import { cn as cnTables } from "cn/vite";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

/** The page runs the Agent's own strategies over past prices, in every build. */
const nodeAlias = {
  "node:fs": path.resolve(__dirname, "./src/hosted/node/fs.ts"),
  "node:path": path.resolve(__dirname, "./src/hosted/node/path.ts"),
  "node:url": path.resolve(__dirname, "./src/hosted/node/url.ts"),
  "node:crypto": path.resolve(__dirname, "./src/hosted/node/crypto.ts"),
  "node:child_process": path.resolve(__dirname, "./src/hosted/node/child-process.ts"),
};

const CN_TABLES = path.resolve(__dirname, "node_modules/.cn/tables.mjs");

/** `cn` knows every Tailwind class. A build only needs the ones in this app, which is a third of the code. */
const smallCn = (): Plugin[] => [
  { ...cnTables({ content: ["src/**/*.{ts,tsx}"], out: CN_TABLES, css: "src/index.css" }), apply: "build" },
  {
    name: "small-cn",
    apply: "build",
    enforce: "pre",
    resolveId: (source, importer) => (source === "./tables.js" && importer?.includes("/cn/dist/") ? CN_TABLES : null),
  },
];

const agentTarget = process.env.VITE_AGENT_URL ?? "http://127.0.0.1:4310";

export default defineConfig(({ mode }) => ({
  plugins: [react(), tailwindcss(), smallCn()],
  resolve: {
    alias: {
      ...nodeAlias,
      ...(mode === "hosted" ? { "@/lib/transport": path.resolve(__dirname, "./src/hosted/transport.ts") } : {}),
      "@": path.resolve(__dirname, "./src"),
    },
  },
  build: {
    outDir: mode === "hosted" ? "dist-hosted" : "dist",
    // Every browser the page works in preloads modules by itself.
    modulePreload: { polyfill: false },
  },
  server: {
    port: Number(process.env.WEB_PORT ?? 5173),
    proxy: {
      "/api": {
        target: agentTarget,
        changeOrigin: true,
      },
    },
  },
}));
