import { describe, test } from "vitest";

const values = Array.from({ length: 100 }, (_, index) => index);

describe("Arrays", () => {
  test("sum", async ({ bench }) => {
    await bench.compare(
      bench("fixture-lib", () => {
        let sum = 0;
        for (const value of values) sum += value;
        return sum;
      }),
      bench("reduce", () => values.reduce((a, b) => a + b, 0)),
      bench("slow", () => values.map((value) => value * 2).reduce((a, b) => a + b, 0)),
      { time: 20 }
    );
  });

  test("copy", async ({ bench }) => {
    await bench.compare(
      bench("fixture-lib", () => values.slice()),
      bench("spread", () => [...values]),
      { time: 20 }
    );
  });

  test("throws", async ({ bench }) => {
    await bench.compare(
      bench("fixture-lib", () => {
        throw new Error("Benchmark <b>broke</b>");
      }),
      bench("other", () => 1),
      { time: 20 }
    );
  });
});

describe("Strings", () => {
  test("join", async ({ bench }) => {
    await bench("fixture-lib", () => values.join(",")).run({ time: 20 });
  });
});
