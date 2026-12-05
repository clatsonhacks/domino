import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

// No React plugin: esbuild's automatic JSX runtime is enough for component tests, and
// @vitejs/plugin-react 6 requires a newer Vite than vitest 3 ships with.
export default defineConfig({
  esbuild: { jsx: "automatic" },
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  test: { environment: "jsdom", include: ["src/**/*.test.{ts,tsx}"] },
});
