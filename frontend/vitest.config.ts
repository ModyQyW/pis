import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "jsdom",
    pool: "vmThreads",
    include: ["frontend/src/**/*.test.{ts,tsx}"],
  },
});
