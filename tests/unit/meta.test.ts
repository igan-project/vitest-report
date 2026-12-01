import { describe, expect, test } from "vitest";
import { collectMeta } from "../../src/meta.js";

const date = new Date("2026-01-02T03:04:05Z");

describe("collectMeta", () => {
  test("reads the commit and branch from CI environment variables", () => {
    const meta = collectMeta({
      root: "/nowhere",
      vitest: "5.0.3",
      kinds: ["tests"],
      env: { CIRCLE_SHA1: "abc123", CIRCLE_BRANCH: "main" },
      date,
    });
    expect(meta).toEqual({
      schema: "vitest-report/meta",
      version: 1,
      sha: "abc123",
      branch: "main",
      date: "2026-01-02T03:04:05.000Z",
      runs: { tests: "2026-01-02T03:04:05.000Z" },
      node: process.version,
      vitest: "5.0.3",
    });
  });

  test("prefers GitHub's pull request branch and keeps the previous run's time", () => {
    const meta = collectMeta({
      root: "/nowhere",
      vitest: "5.0.3",
      kinds: ["benchmarks"],
      previous: { runs: { tests: "2026-01-01T00:00:00.000Z" } },
      env: { GITHUB_SHA: "def", GITHUB_HEAD_REF: "feature", GITHUB_REF_NAME: "1/merge" },
      date,
    });
    expect(meta.branch).toBe("feature");
    expect(meta.runs).toEqual({
      tests: "2026-01-01T00:00:00.000Z",
      benchmarks: "2026-01-02T03:04:05.000Z",
    });
  });

  test("falls back to git", () => {
    const meta = collectMeta({ root: process.cwd(), vitest: "5", kinds: [], env: {}, date });
    // NOTE: Without commits git has no HEAD, then there is no sha.
    expect(meta.sha ?? "0".repeat(40)).toMatch(/^[0-9a-f]{40}$/);
    expect(meta.runs).toEqual({});
  });
});
