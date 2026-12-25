import { defineConfig } from "vitest/config";

/**
 * NOTE: With `REPORT` set (CI's pages job) the package reports on its own tests, from the built
 * `dist` so it runs exactly what is published. Run `pnpm build` first.
 */
const reporters = process.env["REPORT"]
  ? [
      "default",
      (await import("./dist/index.js")).vitestReport({
        outDir: "site",
        descriptions: {
          tests:
            "Every block is one test file, as wide as its tests: unit tests for each module, and end-to-end runs of Vitest on a fixture project with the reporter on.",
        },
      }),
    ]
  : ["default"];

export default defineConfig({
  test: {
    reporters,
    projects: [
      {
        test: {
          name: "unit",
          include: ["tests/unit/**/*.test.ts"],
        },
      },
      {
        test: {
          name: "e2e",
          include: ["tests/e2e/**/*.test.ts"],
          // NOTE: Runs Vitest on the fixture project twice, a test run and a benchmark run.
          testTimeout: 120_000,
        },
      },
    ],
  },
});
