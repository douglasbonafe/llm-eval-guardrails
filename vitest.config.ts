import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    // The CLI tests spawn the real CLI several times.
    testTimeout: 20_000,
  },
});
