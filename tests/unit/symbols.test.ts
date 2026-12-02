import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, test } from "vitest";
import { createSymbolizer, harnessOf } from "../../src/symbols.js";

const root = mkdtempSync(join(tmpdir(), "vitest-report-symbols-"));
const at = (url: string, functionName: string, lineNumber = 0, columnNumber = 0) => ({
  functionName,
  url,
  lineNumber,
  columnNumber,
});

// NOTE: A minified bundle of `src/zone.ts`, its source map maps column 0 to line 1 (`const
// resolveZone`) and column 20 to line 5 (`  format(`), inside `class Yuga`.
const source = [
  "export const resolveZone = (zone: string) => {",
  "  return zone;",
  "};",
  "export class Yuga {",
  "  format() {",
  "    return resolveZone('UTC');",
  "  }",
  "}",
].join("\n");
writeFileSync(
  join(root, "bundle.js"),
  "const e=t=>t;class Q{format(){return e(`UTC`)}}\n//# sourceMappingURL=bundle.js.map"
);
writeFileSync(
  join(root, "bundle.js.map"),
  JSON.stringify({
    version: 3,
    sources: ["src/zone.ts"],
    sourcesContent: [source],
    names: [],
    // NOTE: [0, 0, 0, 0] then [+20 columns, same source, +4 lines, 0].
    mappings: "AAAA,oBAIA", // cspell:disable-line
  })
);
const bundle = pathToFileURL(join(root, "bundle.js")).href;

describe("createSymbolizer", () => {
  const describeFrame = createSymbolizer({ root });

  test("names minified functions after their declaration, through the source map", () => {
    expect(describeFrame(at(bundle, "e", 0, 6))).toEqual({
      label: "src/zone.ts:resolveZone",
      group: "own",
    });
  });

  test("qualifies a method with its class", () => {
    expect(describeFrame(at(bundle, "format", 0, 26))).toEqual({
      label: "src/zone.ts:Yuga.format",
      group: "own",
    });
  });

  test("labels files without a source map relative to the project", () => {
    writeFileSync(join(root, "plain.js"), "export const a = () => 1;");
    expect(describeFrame(at(pathToFileURL(join(root, "plain.js")).href, ""))).toEqual({
      label: "plain.js:(anonymous)",
      group: "own",
    });
  });

  test("labels dependencies package/file:function and groups the runner apart", () => {
    expect(describeFrame(at("file:///x/node_modules/dayjs/esm/index.js", "format"))).toEqual({
      label: "dayjs/index.js:format",
      group: "dependency",
    });
    expect(
      describeFrame(at("file:///x/node_modules/.pnpm/a/node_modules/@scope/pkg/lib/b.js", "go"))
    ).toEqual({ label: "@scope/pkg/b.js:go", group: "dependency" });
    expect(describeFrame(at("file:///x/node_modules/tinybench/dist/index.js", "run"))).toEqual({
      label: "tinybench/index.js:run",
      group: "runner",
    });
  });

  test("labels Node.js modules and builtins", () => {
    expect(describeFrame(at("node:internal/util", "get"))).toEqual({
      label: "node:internal/util:get",
      group: "node",
    });
    expect(describeFrame(at("", "toISOString"))).toEqual({
      label: "toISOString (native)",
      group: "node",
    });
  });

  test("counts the given files as the runner", () => {
    const profiler = join(root, "profiler.js");
    const own = createSymbolizer({ root, runner: [profiler] });
    expect(own(at(pathToFileURL(profiler).href, "loop")).group).toBe("runner");
  });

  test("reads the inline source maps of modules Vitest transformed", () => {
    const map = Buffer.from(
      JSON.stringify({
        version: 3,
        sources: ["src/zone.ts"],
        sourcesContent: [source],
        mappings: "AAAA",
      })
    ).toString("base64");
    const transformed = join(root, "transformed.js");
    const inline = createSymbolizer({
      root,
      sourceMapOf: (path) =>
        path === transformed ? `data:application/json;base64,${map}` : undefined,
    });
    expect(inline(at(transformed, "t"))).toEqual({
      label: "src/zone.ts:resolveZone",
      group: "own",
    });
  });
});

describe("harnessOf", () => {
  const harness = harnessOf("/repo", "/repo/benchmarks/units.bench.ts");

  test("the bench file and the files in its folder are the benchmark's", () => {
    expect(harness("/repo/benchmarks/units.bench.ts")).toBe(true);
    expect(harness("/repo/benchmarks/libraries.ts")).toBe(true);
    expect(harness("/repo/benchmarks/helpers/compile.ts")).toBe(true);
  });

  test("the library's source and other folders aren't", () => {
    expect(harness("/repo/src/index.ts")).toBe(false);
    expect(harness("/repo/dist/index.js")).toBe(false);
    expect(harness("/repo/benchmarks-data/x.ts")).toBe(false);
  });

  test("a bench file at the project root only claims itself", () => {
    const top = harnessOf("/repo", "/repo/a.bench.ts");
    expect(top("/repo/a.bench.ts")).toBe(true);
    expect(top("/repo/src/index.ts")).toBe(false);
  });

  test("the symbolizer groups the benchmark's frames as harness, through source maps too", () => {
    const describeFrame = createSymbolizer({
      root,
      harness: (path) => path.endsWith("plain.js") || path.endsWith(join("src", "zone.ts")),
    });
    expect(describeFrame(at(pathToFileURL(join(root, "plain.js")).href, "")).group).toBe("harness");
    expect(describeFrame(at(bundle, "e", 0, 6))).toEqual({
      label: "src/zone.ts:resolveZone",
      group: "harness",
    });
  });
});
