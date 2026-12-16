import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";

export default defineConfig({
  root: "web",
  plugins: [react()],
  resolve: {
    alias: {
      "@shared": fileURLToPath(new URL("./src/shared", import.meta.url)),
      "@": fileURLToPath(new URL("./web/src", import.meta.url)),
    },
  },
  build: { outDir: "../dist/web", emptyOutDir: true, chunkSizeWarningLimit: 3000 },
  server: { port: 5173, proxy: { "/api": "http://127.0.0.1:8765", "/raw": "http://127.0.0.1:8765" } },
});
