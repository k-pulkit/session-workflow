import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

// Server tests in test/ (node); web tests in web/test/ (jsdom, set per file). The aliases match vite.config.ts.
export default defineConfig({
  esbuild: { jsx: "automatic" },
  resolve: {
    alias: {
      "@shared": fileURLToPath(new URL("./src/shared", import.meta.url)),
      "@": fileURLToPath(new URL("./web/src", import.meta.url)),
    },
  },
  test: { root: ".", include: ["test/**/*.test.ts", "web/test/**/*.test.tsx"] },
});
