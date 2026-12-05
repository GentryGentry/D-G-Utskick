import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
// "@/..." is the same alias the app uses (tsconfig paths), so pages and actions can be tested as they are.
export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  test: { include: ["tests/unit/**/*.test.ts"] },
});
