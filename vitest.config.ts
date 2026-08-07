import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

// Resolve the project's "@/..." path alias (tsconfig paths) inside Vitest so
// pure modules that use runtime "@/lib/..." value imports can be unit-tested.
// Node environment is the default; no other behaviour is changed.
export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL(".", import.meta.url)),
    },
  },
});
