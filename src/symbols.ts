/**
 * Names the frames of a profile: through source maps when the script has one, with paths relative
 * to the project for its own code and `package/file` for dependencies.
 *
 * @module
 */
import { existsSync, readFileSync } from "node:fs";
import { basename, dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import type { CallFrame, FrameInfo } from "./fold.js";
import { declarationsOf, decodeVlq, type SourceMap } from "./size.js";

/**
 * The packages that run benchmarks rather than being benchmarked.
 */
const RUNNERS =
  /^(?:vitest|@vitest\/.*|tinybench|tinypool|tinyspy|birpc|vite|vite-node|@igan\/vitest-report)$/;

interface Mapping {
  sources: string[];
  contents: (string | null)[];
  /**
   * Per generated line, the segments as `[column, source, line]`, sorted by column.
   */
  lines: [column: number, source: number, line: number][][];
}

const toPath = (url: string): string | null => {
  if (url.startsWith("file://")) {
    try {
      return fileURLToPath(url.replace(/[?#].*$/, ""));
    } catch {
      return null;
    }
  }
  return isAbsolute(url) ? url.replace(/[?#].*$/, "") : null;
};

const parseMap = (map: SourceMap, base: string): Mapping => {
  const lines: Mapping["lines"] = [];
  let source = 0;
  let line = 0;
  for (const group of map.mappings.split(";")) {
    const segments: Mapping["lines"][number] = [];
    let column = 0;
    for (const raw of group.split(",")) {
      if (!raw) continue;
      const values = decodeVlq(raw);
      column += values[0] ?? 0;
      if (values.length < 4) continue;
      source += values[1] ?? 0;
      line += values[2] ?? 0;
      segments.push([column, source, line]);
    }
    lines.push(segments.toSorted((a, b) => a[0] - b[0]));
  }
  const root = map.sourceRoot ? map.sourceRoot.replace(/\/?$/, "/") : "";
  return {
    sources: map.sources.map((entry) => {
      const name = `${root}${entry ?? ""}`;
      const path = toPath(name);
      return path ?? resolve(base, name.replace(/^[a-z]+:\/\/\/?/i, ""));
    }),
    contents: map.sourcesContent ?? [],
    lines,
  };
};

const readMap = (url: string, script: string | null): Mapping | null => {
  try {
    if (url.trimStart().startsWith("{"))
      return parseMap(JSON.parse(url) as SourceMap, script ? dirname(script) : process.cwd());
    if (url.startsWith("data:")) {
      const comma = url.indexOf(",");
      const body = url.slice(comma + 1);
      const json = url.slice(0, comma).endsWith(";base64")
        ? Buffer.from(body, "base64").toString("utf8")
        : decodeURIComponent(body);
      return parseMap(JSON.parse(json) as SourceMap, script ? dirname(script) : process.cwd());
    }
    const path = toPath(url) ?? (script ? resolve(dirname(script), url) : null);
    if (!path || !existsSync(path)) return null;
    return parseMap(JSON.parse(readFileSync(path, "utf8")) as SourceMap, dirname(path));
  } catch {
    return null;
  }
};

/**
 * The source map comment of a file on disk, for scripts V8 didn't report a map for.
 */
const mapComment = (path: string): string | undefined => {
  try {
    const text = readFileSync(path, "utf8");
    const comment = text.slice(-4096).match(/\/\/[#@] sourceMappingURL=(\S+)\s*$/)?.[1];
    if (comment) return comment;
    return existsSync(`${path}.map`) ? `${basename(path)}.map` : undefined;
  } catch {
    return undefined;
  }
};

/**
 * The package a path in node_modules belongs to and the path inside it.
 */
const packageOf = (path: string): { name: string; file: string } | null => {
  const parts = path.split(sep).join("/").split("/node_modules/");
  if (parts.length < 2) return null;
  const rest = parts.at(-1)!.split("/");
  const scoped = rest[0]?.startsWith("@");
  const name = rest.slice(0, scoped ? 2 : 1).join("/");
  return { name, file: rest.slice(scoped ? 2 : 1).join("/") };
};

/**
 * Whether a name looks minified: one or two characters, like `e` or `Q`.
 */
const mangled = (name: string): boolean => /^[\w$]{1,2}$/.test(name);

/**
 * Whether one of the project's files belongs to the benchmark rather than to the library it
 * measures: the bench file Vitest is running, and any file in its folder or below it (other bench
 * files, helpers such as a shared `libraries.ts`), unless that folder is the project root.
 */
export const harnessOf = (root: string, benchFile: string): ((path: string) => boolean) => {
  const folder = dirname(benchFile);
  return (path) => path === benchFile || (folder !== root && path.startsWith(`${folder}${sep}`));
};

/**
 * Creates the `describe` function {@link foldSamples} labels frames with.
 *
 * - `root` is the project: its own files are labeled relative to it.
 * - `sourceMapOf` returns the source map (JSON or a URL) of a module that runs from other code than
 *   its file's, e.g. the inline map of a module Vitest transformed. Other files' maps come from
 *   their source map comment or `<file>.map`.
 * - `runner` are files that count as the runner wherever they are, e.g. the profiler itself.
 * - `harness` tells the project's own files that belong to the benchmark (the bench file and its
 *   helpers) from the library it measures; their frames get the group `harness`.
 */
export const createSymbolizer = ({
  root,
  sourceMapOf = () => undefined,
  harness = () => false,
  runner = [],
}: {
  root: string;
  sourceMapOf?: (path: string) => string | undefined;
  harness?: (path: string) => boolean;
  runner?: string[];
}): ((frame: CallFrame) => FrameInfo) => {
  const maps = new Map<string, Mapping | null>();
  const declarations = new Map<string, ReturnType<typeof declarationsOf>>();
  const cache = new Map<string, FrameInfo>();

  const mappingOf = (path: string): Mapping | null => {
    if (!maps.has(path)) {
      const url = sourceMapOf(path) ?? mapComment(path);
      maps.set(path, url ? readMap(url, path) : null);
    }
    return maps.get(path) ?? null;
  };

  const ownerOf = (mapping: Mapping, source: number, line: number): string | undefined => {
    const path = mapping.sources[source]!;
    if (!declarations.has(path)) {
      let text = mapping.contents[source] ?? null;
      if (text === null) {
        try {
          text = readFileSync(path, "utf8");
        } catch {
          text = "";
        }
      }
      declarations.set(path, declarationsOf(text));
    }
    let owner: string | undefined;
    for (const declaration of declarations.get(path)!) {
      if (declaration.line > line) break;
      owner = declaration.name;
    }
    return owner;
  };

  const fileLabel = (path: string): { file: string; group: FrameInfo["group"] } => {
    const pkg = packageOf(path);
    if (pkg)
      return {
        file: `${pkg.name}/${basename(pkg.file)}`,
        group: RUNNERS.test(pkg.name) ? "runner" : "dependency",
      };
    const local = relative(root, path).split(sep).join("/");
    return {
      file: local.startsWith("../") ? path : local,
      group: harness(path) ? "harness" : "own",
    };
  };

  const describe = (frame: CallFrame): FrameInfo => {
    const name = frame.functionName;
    if (!frame.url) return { label: name ? `${name} (native)` : "(native)", group: "node" };
    if (frame.url.startsWith("node:"))
      return { label: `${frame.url}:${name || "(anonymous)"}`, group: "node" };
    const path = toPath(frame.url);
    if (!path) return { label: `${frame.url}:${name || "(anonymous)"}`, group: "dependency" };
    const isRunner = runner.includes(path);

    const mapping = isRunner ? null : mappingOf(path);
    const segment = mapping?.lines[frame.lineNumber]?.findLast(
      ([column]) => column <= frame.columnNumber
    );
    if (mapping && segment) {
      const [, source, line] = segment;
      const original = mapping.sources[source]!;
      const { file, group } = fileLabel(original);
      const owner = ownerOf(mapping, source, line);
      // NOTE: A declaration names the function only when the code is minified or anonymous, or when
      // it is the same function with its class or object (`format` in `Yuga.format`).
      const label =
        owner && owner !== "(module code)" && owner !== "(setup loop)"
          ? !name || mangled(name) || owner === name || owner.endsWith(`.${name}`)
            ? owner
            : name
          : name && !mangled(name)
            ? name
            : `${line + 1}`;
      return { label: `${file}:${label}`, group: isRunner ? "runner" : group };
    }
    const { file, group } = fileLabel(path);
    return {
      label: `${file}:${name || "(anonymous)"}`,
      group: isRunner ? "runner" : group,
    };
  };

  return (frame) => {
    const key = `${frame.scriptId ?? ""}\0${frame.url}\0${frame.lineNumber}\0${frame.columnNumber}\0${frame.functionName}`;
    let info = cache.get(key);
    if (!info) cache.set(key, (info = describe(frame)));
    return info;
  };
};
