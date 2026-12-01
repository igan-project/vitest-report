import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import {
  analyzeBundle,
  analyzeFile,
  declarationsOf,
  decodeVlq,
  shortenSources,
  type SourceMap,
} from "../../src/size.js";

const fixture = (path: string) =>
  fileURLToPath(new URL(`../fixtures/bundle/${path}`, import.meta.url));
const code = readFileSync(fixture("index.js"), "utf8");
const map = JSON.parse(readFileSync(fixture("index.js.map"), "utf8")) as SourceMap;
const sum = (report: ReturnType<typeof analyzeBundle>) =>
  report.files.flatMap(([, items]) => items).reduce((total, [, bytes]) => total + bytes, 0);
const labels = (report: ReturnType<typeof analyzeBundle>, file: string) =>
  Object.fromEntries(report.files.find(([name]) => name === file)?.[1] ?? []);

describe("decodeVlq", () => {
  test("decodes base64 VLQ segments", () => {
    expect(decodeVlq("AAAA")).toEqual([0, 0, 0, 0]);
    expect(decodeVlq("AACA")).toEqual([0, 0, 1, 0]);
    expect(decodeVlq("D")).toEqual([-1]);
    expect(decodeVlq("gB")).toEqual([16]);
  });
});

describe("declarationsOf", () => {
  test("finds top-level declarations, class members and object members", () => {
    const text = [
      "export const table = {",
      "  a: 1,",
      "  run() {},",
      "};",
      "export class Thing {",
      "  go(): void {",
      "    if (x) return;",
      "  }",
      "}",
      "Thing.prototype.extra = 1;",
      "setup();",
    ].join("\n");
    expect(declarationsOf(text)).toEqual([
      { line: 0, name: "table" },
      { line: 1, name: "table.a", object: "table" },
      { line: 2, name: "table.run" },
      { line: 4, name: "Thing" },
      { line: 5, name: "Thing.go" },
      { line: 9, name: "Thing.prototype.extra" },
      { line: 10, name: "(module code)" },
    ]);
  });
});

describe("shortenSources", () => {
  test("drops ./, ../ and the shared folder", () => {
    expect(
      shortenSources(["../src/a.ts", "../src/lib/b.ts", "../node_modules/x/index.js"])
    ).toEqual(["a.ts", "lib/b.ts", "node_modules/x/index.js"]);
    expect(shortenSources(["../bundle-src/greet.ts"])).toEqual(["greet.ts"]);
  });
});

describe("analyzeBundle", () => {
  const report = analyzeBundle(code, map, { bundle: "index.js" });

  test("adds up to the bundle's UTF-8 bytes exactly", () => {
    const stripped = code.replace(/\n?\/\/# sourceMappingURL=\S*\s*$/, "");
    expect(report.total).toBe(Buffer.byteLength(stripped));
    // NOTE: The fixture has non-ASCII text ("Grüß", "février", an emoji), bytes aren't characters.
    expect(report.total).toBeGreaterThan(stripped.length);
    expect(sum(report)).toBe(report.total);
  });

  test("has the schema and a brotli size", () => {
    expect(report).toMatchObject({ schema: "vitest-report/sizes", version: 1, bundle: "index.js" });
    expect(report.brotli).toBeGreaterThan(0);
    expect(report.brotli).toBeLessThan(report.total);
  });

  test("attributes bytes to source files and declarations, largest first", () => {
    expect(report.files.map(([file]) => file).toSorted()).toEqual([
      "(bundler output)",
      "counter.ts",
      "greet.ts",
      "index.ts",
    ]);
    const sizes = report.files.map(([, items]) =>
      items.reduce((total, [, bytes]) => total + bytes, 0)
    );
    expect(sizes).toEqual(sizes.toSorted((a, b) => b - a));
    expect(Object.keys(labels(report, "counter.ts")).toSorted()).toEqual([
      "Counter",
      "Counter.increment",
      "Counter.reset",
    ]);
    expect(labels(report, "greet.ts")).toHaveProperty("greet");
  });

  test("folds object literal members into the object, unless asked not to", () => {
    expect(Object.keys(labels(report, "index.ts")).toSorted()).toEqual([
      "months",
      "shout",
      "units",
    ]);
    const unfolded = analyzeBundle(code, map, { foldObjects: false });
    expect(Object.keys(labels(unfolded, "index.ts"))).toContain("units.day");
    expect(sum(unfolded)).toBe(report.total);
  });

  test("folds named declarations and patterns", () => {
    const folded = analyzeBundle(code, map, { fold: ["Counter"] });
    expect(Object.keys(labels(folded, "counter.ts"))).toEqual(["Counter"]);
    const pattern = analyzeBundle(code, map, { fold: [/^Counter\.reset$/] });
    expect(Object.keys(labels(pattern, "counter.ts")).toSorted()).toEqual([
      "Counter",
      "Counter.increment",
    ]);
    expect(sum(folded)).toBe(folded.total);
  });

  test("folds every match of a global or sticky pattern, not every other one", () => {
    // NOTE: One generated line per source line, so each line is one declaration.
    const source = [
      "export const en = {};",
      "en.months = 1;",
      "en.days = 2;",
      "en.eras = 3;",
      "en.zones = 4;",
    ].join("\n");
    const table = {
      sources: ["en.ts"],
      sourcesContent: [source],
      mappings: "AAAA;AACA;AACA;AACA;AACA",
    };
    const bundle = ["aaaa", "bbbb", "cccc", "dddd", "eeee"].join("\n");
    for (const rule of [/^en\./g, /^en\./y, /^en\./gy]) {
      const folded = analyzeBundle(bundle, table, { fold: [rule] });
      expect(labels(folded, "en.ts")).toEqual({ en: 20 });
      expect(rule.lastIndex).toBe(0);
    }
  });

  test("puts bytes without a mapping under (bundler output)", () => {
    const bare = analyzeBundle("ab\ncd", { sources: [], mappings: "" });
    expect(bare.files).toEqual([
      [
        "(bundler output)",
        [
          ["(unmapped)", 4],
          ["(newlines)", 1],
        ],
      ],
    ]);
    expect(bare.total).toBe(5);
  });
});

describe("analyzeFile", () => {
  test("finds the source map through the sourceMappingURL comment", async () => {
    const report = await analyzeFile(fixture("index.js"));
    expect(report.bundle).toBe("index.js");
    expect(sum(report)).toBe(report.total);
  });
});
