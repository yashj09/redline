import path from "node:path";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

const hostedAlias = {
  "@/lib/transport": path.resolve(__dirname, "./src/hosted/transport.ts"),
  "node:fs": path.resolve(__dirname, "./src/hosted/node/fs.ts"),
  "node:path": path.resolve(__dirname, "./src/hosted/node/path.ts"),
  "node:url": path.resolve(__dirname, "./src/hosted/node/url.ts"),
  "node:crypto": path.resolve(__dirname, "./src/hosted/node/crypto.ts"),
  "node:child_process": path.resolve(__dirname, "./src/hosted/node/child-process.ts"),
};

const agentTarget = process.env.VITE_AGENT_URL ?? "http://127.0.0.1:4310";

export default defineConfig(({ mode }) => ({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      ...(mode === "hosted" ? hostedAlias : {}),
      "@": path.resolve(__dirname, "./src"),
    },
  },
  build: { outDir: mode === "hosted" ? "dist-hosted" : "dist" },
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
