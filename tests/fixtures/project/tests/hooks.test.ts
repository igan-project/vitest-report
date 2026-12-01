import { afterAll, describe, expect, test } from "vitest";

// NOTE: Every test here passes; the errors are outside them, in hooks and a stray promise.
afterAll(() => {
  throw new Error("A file's afterAll fails <on purpose>");
});

describe("Hooks", () => {
  afterAll(() => {
    throw new Error("A describe's afterAll fails on purpose");
  });

  test("passes", () => {
    expect(true).toBe(true);
  });
});

test("leaves a rejection behind", () => {
  void Promise.reject(new Error("An unhandled rejection on purpose"));
});
