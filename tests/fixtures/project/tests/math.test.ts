import { describe, expect, test } from "vitest";

describe("Math", () => {
  test("adds", () => {
    expect(1 + 1).toBe(2);
  });

  test("multiplies", () => {
    expect(2 * 3).toBe(6);
  });

  describe("Edge cases", () => {
    test("divides by zero", () => {
      expect(1 / 0).toBe(Infinity);
    });

    test("<script>alert('escaped')</script>", () => {
      expect(0.1 + 0.2).toBe(0.3);
    });

    test.skip("is skipped", () => {});
  });
});

test("top level", () => {
  expect([1, 2].length).toBe(2);
});
