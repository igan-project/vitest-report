/**
 * The size analyzer behind `vitest-report size`: attributes every byte of a minified bundle to the
 * source file and declaration that produced it, through the bundle's source map.
 *
 * @module
 */
import { readFile } from "node:fs/promises";
import { basename, dirname, resolve } from "node:path";
import { brotliCompressSync, constants } from "node:zlib";
import { SCHEMA_VERSION, type SizesReport } from "./schema.js";

/**
 * A version 3 source map, the fields the analyzer reads.
 */
export interface SourceMap {
  sources: (string | null)[];
  sourcesContent?: (string | null)[];
  sourceRoot?: string;
  mappings: string;
}

/**
 * Options for {@link analyzeBundle}.
 */
export interface SizeOptions {
  /**
   * Fold the data members of object literals (`const table = { a: 1, b: 2 }`) into the object's own
   * item (`table`) instead of one item per member. Methods, arrow functions and class members
   * always keep their own items.
   *
   * @default true
   */
  foldObjects?: boolean;
  /**
   * Declarations whose members fold into the declaration's own item, e.g. `["en"]` for a lookup
   * table built by assignment (`en.months = …`). A regular expression folds every label it matches
   * into the label's first segment.
   */
  fold?: (string | RegExp)[];
}

const BASE64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/**
 * Decodes one source map segment of base64 VLQs.
 */
export const decodeVlq = (segment: string): number[] => {
  const values: number[] = [];
  let value = 0;
  let shift = 0;
  for (const char of segment) {
    const digit = BASE64.indexOf(char);
    value += (digit & 31) << shift;
    if (digit & 32) shift += 5;
    else {
      values.push(value & 1 ? -(value >>> 1) : value >>> 1);
      value = 0;
      shift = 0;
    }
  }
  return values;
};

interface Declaration {
  line: number;
  name: string;
  /**
   * Set for the members of an object literal.
   */
  object?: string;
}

const DECLARATION =
  /^(?:export\s+)?(?:default\s+)?(?:declare\s+)?(?:async\s+)?(?:const|let|var|function\*?|class|namespace|enum)\s+([\w$]+)/;
const ASSIGNMENT = /^([\w$]+(?:\.[\w$]+)+)\s*=/;
const STATEMENT = /^ {2}(if|for|while|switch|return|const|let|var|throw|try|do)\b/;
const MEMBER =
  /^ {2}(?:static\s+)?(?:readonly\s+)?(?:get\s+|set\s+|async\s+)?(\[?[\w$.]+\]?)\s*[(<:?]/;

const isData = (line: string): boolean =>
  /^ {2}[\w$"'[\].]+\??\s*:/.test(line) && !/=>|\bfunction\b/.test(line);

/**
 * Finds the declarations of a source file by line: top-level ones at indent 0, and the members of
 * classes and object literals at indent 2. Every byte belongs to the closest declaration above it.
 */
export const declarationsOf = (text: string): Declaration[] => {
  const declarations: Declaration[] = [];
  let parent: { name: string; object: boolean } | null = null;
  text.split("\n").forEach((line, index) => {
    let match;
    if ((match = line.match(DECLARATION))) {
      const name = match[1] as string;
      declarations.push({ line: index, name });
      const isClass = /\bclass\b/.test(line);
      const isObject = !isClass && /=\s*[(<]?[^=]*\{\s*$/.test(line) && !line.includes("=>");
      parent = isClass || isObject ? { name, object: isObject } : null;
    } else if ((match = line.match(ASSIGNMENT))) {
      declarations.push({ line: index, name: match[1] as string });
      parent = null;
    } else if (/^for\s*\(/.test(line)) {
      declarations.push({ line: index, name: "(setup loop)" });
      parent = null;
    } else if (/^\S/.test(line) && !/^[}\])]/.test(line)) {
      declarations.push({ line: index, name: "(module code)" });
      parent = null;
    } else if (parent && !STATEMENT.test(line) && (match = line.match(MEMBER))) {
      declarations.push({
        line: index,
        name: `${parent.name}.${match[1]}`,
        // NOTE: Only data members fold (`key: value`), methods and arrow functions keep their tile.
        ...(parent.object && isData(line) ? { object: parent.name } : {}),
      });
    }
  });
  return declarations;
};

/**
 * Source paths without `./`, `../` and the folder every source shares, e.g. `src/`.
 */
export const shortenSources = (sources: string[]): string[] => {
  const clean = sources.map((source) =>
    source
      .replace(/\\/g, "/")
      .replace(/^[a-z]+:\/\/\/?/i, "")
      .replace(/^(?:\.{1,2}\/)+/, "")
  );
  const own = clean.filter((source) => !source.includes("node_modules/"));
  if (!own.length) return clean;
  let prefix = own[0]!.slice(0, own[0]!.lastIndexOf("/") + 1);
  for (const source of own)
    while (prefix && !source.startsWith(prefix)) prefix = prefix.replace(/[^/]*\/$/, "");
  return clean.map((source) =>
    prefix && source.startsWith(prefix) ? source.slice(prefix.length) : source
  );
};

const UNMAPPED = "(bundler output)";

const sum = (labels: Map<string, number>): number =>
  [...labels.values()].reduce((a, b) => a + b, 0);

/**
 * Attributes every byte of `code` to a source file and declaration. The bytes of the result add up
 * to the bundle's size in UTF-8 exactly; bytes without a mapping go to `(bundler output)`.
 */
export const analyzeBundle = (
  code: string,
  map: SourceMap,
  options: SizeOptions & { bundle?: string } = {}
): SizesReport => {
  const { foldObjects = true, fold = [], bundle = "bundle.js" } = options;
  code = code.replace(/\n?\/\/# sourceMappingURL=\S*\s*$/, "");

  const sources = shortenSources(
    map.sources.map(
      (source) => `${map.sourceRoot ? `${map.sourceRoot.replace(/\/?$/, "/")}` : ""}${source ?? ""}`
    )
  );
  const declarations = map.sources.map((_, index) =>
    declarationsOf(map.sourcesContent?.[index] ?? "")
  );
  const labelOf = (declaration: Declaration | undefined): string => {
    if (!declaration) return "(module code)";
    const { name, object } = declaration;
    const head = name.split(".")[0] as string;
    // NOTE: `search()` ignores and restores `lastIndex`, `test()` would make a `g` or `y` pattern
    // skip every other match.
    if (
      fold.some((rule) =>
        typeof rule === "string" ? rule === head && name !== head : name.search(rule) !== -1
      )
    )
      return head;
    return foldObjects && object ? object : name;
  };
  const ownerOf = (source: number, line: number): string => {
    let owner: Declaration | undefined;
    for (const declaration of declarations[source] ?? []) {
      if (declaration.line > line) break;
      owner = declaration;
    }
    return labelOf(owner);
  };

  const files = new Map<string, Map<string, number>>();
  const add = (file: string, label: string, bytes: number) => {
    if (bytes <= 0) return;
    if (!files.has(file)) files.set(file, new Map());
    const labels = files.get(file)!;
    labels.set(label, (labels.get(label) ?? 0) + bytes);
  };

  const lines = code.split("\n");
  const groups = map.mappings.split(";");
  let source = 0;
  let originalLine = 0;
  lines.forEach((text, generatedLine) => {
    const segments: [column: number, source: number, line: number][] = [];
    let column = 0;
    for (const raw of (groups[generatedLine] ?? "").split(",").filter(Boolean)) {
      const values = decodeVlq(raw);
      column += values[0] ?? 0;
      if (values.length > 1) {
        source += values[1] ?? 0;
        originalLine += values[2] ?? 0;
        segments.push([column, source, originalLine]);
      } else segments.push([column, -1, -1]);
    }
    // NOTE: Columns count UTF-16 code units, the report counts UTF-8 bytes of each slice.
    const bytes = (start: number, end: number) =>
      Buffer.byteLength(text.slice(Math.min(start, text.length), Math.min(end, text.length)));
    add(UNMAPPED, "(unmapped)", bytes(0, segments[0]?.[0] ?? text.length));
    if (generatedLine < lines.length - 1) add(UNMAPPED, "(newlines)", 1);
    segments.forEach(([start, file, line], index) => {
      const end = segments[index + 1]?.[0] ?? text.length;
      if (file < 0 || sources[file] === undefined) add(UNMAPPED, "(unmapped)", bytes(start, end));
      else add(sources[file], ownerOf(file, line), bytes(start, end));
    });
  });

  return {
    schema: "vitest-report/sizes",
    version: SCHEMA_VERSION,
    bundle,
    total: Buffer.byteLength(code),
    brotli: brotliCompressSync(code, {
      params: { [constants.BROTLI_PARAM_QUALITY]: constants.BROTLI_MAX_QUALITY },
    }).length,
    files: [...files]
      .toSorted((a, b) => sum(b[1]) - sum(a[1]))
      .map(([file, labels]) => [file, [...labels].toSorted((a, b) => b[1] - a[1])]),
  };
};

/**
 * Reads a bundle and its source map (from its `sourceMappingURL` comment, or `<bundle>.map`) and
 * analyzes it with {@link analyzeBundle}. The map must include `sourcesContent`.
 */
export const analyzeFile = async (
  bundlePath: string,
  options: SizeOptions & { map?: string } = {}
): Promise<SizesReport> => {
  const code = await readFile(bundlePath, "utf8");
  const comment = code.match(/\/\/# sourceMappingURL=(\S+)\s*$/)?.[1];
  const mapPath =
    options.map ??
    (comment && !comment.startsWith("data:")
      ? resolve(dirname(bundlePath), comment)
      : `${bundlePath}.map`);
  const map = JSON.parse(await readFile(mapPath, "utf8")) as SourceMap;
  return analyzeBundle(code, map, { ...options, bundle: basename(bundlePath) });
};
