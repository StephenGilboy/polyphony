import { defineConfig } from "vitest/config";

// The no-browser layer: contrast, tokens, markup, the pure parts of the
// browser checks and the no-rule-off guard. Node pool (the testkit is not a
// Worker). Playwright specs (*.spec.ts) belong to the a11y script.
export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    pool: "forks",
  },
});
