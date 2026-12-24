import { describe, expect, test } from "vitest";
import { isVariant, rank } from "../../src/page/ranking.js";
import type { BenchmarkTask } from "../../src/schema.js";

const task = (name: string, hz: number, rme = 0.1): BenchmarkTask => ({
  name,
  hz,
  rme,
  mean: 1000 / hz,
  p99: 1000 / hz,
  samples: 100,
  rank: 1,
});

const near = (mine: number, other: number) =>
  rank([task("mine", mine, 10), task("other", other, 10)], "mine", null);

const net = (exact: number, unsure: number) =>
  rank(
    [task("nothing", 1e9), task("mine", 5e8, exact), task("other", 1e9 / 2.2, unsure)],
    "mine",
    "nothing"
  ).best?.outcome;

describe("isVariant", () => {
  test("is the subject's name with something in brackets after it", () => {
    expect(isVariant("mine (fr)", "mine")).toBe(true);
    expect(isVariant("mine", "mine")).toBe(false);
    expect(isVariant("mine-fast", "mine")).toBe(false);
    expect(isVariant("mine (fr) and more", "mine")).toBe(false);
    expect(isVariant("other (mine)", "mine")).toBe(false);
    expect(isVariant("mine (fr)", null)).toBe(false);
  });
});

describe("rank", () => {
  test("a variant of the subject is never its opponent", () => {
    const { best, first } = rank(
      [task("mine", 200), task("mine (fr)", 900), task("other", 100)],
      "mine",
      null
    );
    expect(best).toMatchObject({ name: "other", outcome: "ahead", text: "2.0× faster" });
    expect(first).toBe(true);
    expect(rank([task("mine", 200), task("mine (fr)", 900)], "mine", null).best).toBeNull();
  });

  test("a difference within the two margins of error is a tie, for either side", () => {
    expect(near(115, 100).best?.outcome).toBe("tie");
    expect(near(100, 115).best?.outcome).toBe("tie");
    expect(near(150, 100).best?.outcome).toBe("ahead");
    expect(near(100, 150).best?.outcome).toBe("behind");
  });

  test("a tie counts for the side that measured faster", () => {
    expect(rank([task("mine", 101, 5), task("other", 100, 5)], "mine", null).first).toBe(true);
    expect(rank([task("mine", 100, 5), task("other", 101, 5)], "mine", null).first).toBe(false);
  });

  test("the subject is first at the very same rate, in any order", () => {
    const tasks = [task("other", 100), task("mine", 100)];
    expect(rank(tasks, "mine", null).first).toBe(true);
    expect(rank(tasks.toReversed(), "mine", null).first).toBe(true);
  });

  test("above the floor, both margins of error count for a tie", () => {
    expect(net(1, 10)).toBe("tie");
    expect(net(10, 1)).toBe("tie");
    expect(net(1, 1)).toBe("ahead");
  });

  test("a task without a usable rate or margin of error is never compared", () => {
    const broken = [0, null, Number.POSITIVE_INFINITY] as number[];
    for (const hz of broken) {
      const { best, contenders } = rank([task("mine", 100), task("other", hz)], "mine", null);
      expect(best).toBeNull();
      expect(contenders.map(({ name }) => name)).toEqual(["mine"]);
    }
    const unsure = task("other", 50, null as unknown as number);
    expect(rank([task("mine", 100), unsure], "mine", null).best).toBeNull();
  });

  test("a factor that rounds to 1.0 is a tie however exact the numbers are", () => {
    expect(rank([task("mine", 104, 0), task("other", 100, 0)], "mine", null).best).toMatchObject({
      outcome: "tie",
      text: "too close to call",
    });
  });

  test("compares with every other library, the fastest first", () => {
    const { duels } = rank([task("slow", 1), task("mine", 10), task("quick", 100)], "mine", null);
    expect(duels.map(({ name, outcome }) => [name, outcome])).toEqual([
      ["quick", "behind"],
      ["slow", "ahead"],
    ]);
  });

  test("the floor is no contender, and nothing is compared without a subject", () => {
    const tasks = [task("nothing", 1000), task("mine", 200), task("other", 100)];
    expect(rank(tasks, "mine", "nothing").contenders.map(({ name }) => name)).toEqual([
      "mine",
      "other",
    ]);
    expect(rank(tasks, null, "nothing").best).toBeNull();
  });
});
