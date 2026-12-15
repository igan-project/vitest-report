#!/usr/bin/env node
import { spawn } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import { parseArgs, type ParseArgsOptionsConfig } from "node:util";
import { MergeError, mergeDirs } from "./merge-dirs.js";
import { serve } from "./serve.js";
import { analyzeFile } from "./size.js";

const HELP = `Usage: vitest-report <command> [options]

Commands:
  size <bundle.js>   Write sizes.json: every byte of a minified bundle by source file and
                     declaration, through its source map (with sourcesContent).
    --out <dir>        The report folder (default: vitest-report)
    --output <file>    Write to this file instead of <out>/sizes.json
    --map <file>       The source map (default: from sourceMappingURL, or <bundle>.map)
    --fold <names>     Comma-separated declarations whose members fold into one tile
    --no-fold-objects  Keep object literal members as separate tiles

  merge <dir...>     Merge report folders into one complete report (data files and page), for
                     reports made on several machines. A later folder wins where two have the
                     same file (same project and path). --out may be one of the folders.
    --out <dir>        The merged report folder (required)

  serve [dir]        Serve a report folder on http://127.0.0.1 (default: vitest-report)
    --port <port>      The port (default: 4173)
    --open             Open it in the browser

  open [dir]         Same as serve --open

  help               Show this help (also --help or -h, on any command)
`;

const fail = (message: string): never => {
  process.stderr.write(`${message}\n\n${HELP}`);
  process.exit(1);
};

/**
 * Parses a command's arguments, `--help` (or `-h`) prints the usage, an unknown or malformed option
 * is a usage error instead of a stack trace.
 */
const parse = <T extends ParseArgsOptionsConfig>(args: string[], options: T) => {
  try {
    const parsed = parseArgs({
      args,
      allowPositionals: true,
      allowNegative: true,
      options: { ...options, help: { type: "boolean", short: "h" } },
    });
    if ((parsed.values as Record<string, unknown>)["help"]) {
      process.stdout.write(HELP);
      process.exit(0);
    }
    return parsed;
  } catch (error) {
    return fail(`vitest-report: ${(error as Error).message}`);
  }
};

const browse = (url: string) => {
  const [command, ...args] =
    process.platform === "darwin"
      ? ["open", url]
      : process.platform === "win32"
        ? ["cmd", "/c", "start", "", url]
        : ["xdg-open", url];
  spawn(command as string, args, { stdio: "ignore", detached: true }).unref();
};

const [command, ...rest] = process.argv.slice(2);

if (command === "size") {
  const { values, positionals } = parse(rest, {
    out: { type: "string", default: "vitest-report" },
    output: { type: "string" },
    map: { type: "string" },
    fold: { type: "string" },
    "fold-objects": { type: "boolean", default: true },
  });
  const [bundle] = positionals;
  if (!bundle) fail("vitest-report size: missing the bundle path.");
  const output = resolve(values.output ?? join(values.out, "sizes.json"));
  const report = await analyzeFile(resolve(bundle as string), {
    ...(values.map ? { map: resolve(values.map) } : {}),
    fold:
      values.fold
        ?.split(",")
        .map((name) => name.trim())
        .filter(Boolean) ?? [],
    foldObjects: values["fold-objects"],
  });
  await mkdir(dirname(output), { recursive: true });
  await writeFile(output, JSON.stringify(report));
  console.log(
    `Size map: ${report.total} B minified, ${report.brotli} B brotli, ${report.files.length} files → ${relative(process.cwd(), output).startsWith("..") ? output : relative(process.cwd(), output)}`
  );
} else if (command === "merge") {
  const { values, positionals } = parse(rest, { out: { type: "string" } });
  if (!positionals.length) fail("vitest-report merge: missing the report folders to merge.");
  if (!values.out) fail("vitest-report merge: missing --out <dir>.");
  try {
    const kinds = await mergeDirs(positionals, values.out as string);
    console.log(`Merged ${positionals.length} folders (${kinds.join(", ")}) → ${values.out}`);
  } catch (error) {
    if (!(error instanceof MergeError)) throw error;
    fail(`vitest-report merge: ${error.message}`);
  }
} else if (command === "serve" || command === "open") {
  const { values, positionals } = parse(rest, {
    port: { type: "string", default: "4173" },
    open: { type: "boolean", default: false },
  });
  const dir = positionals[0] ?? "vitest-report";
  const port = Number(values.port);
  if (!Number.isInteger(port) || port < 0 || port > 65535)
    fail(`vitest-report: bad port ${values.port}.`);
  const server = await serve(dir, port);
  const address = server.address();
  const url = `http://127.0.0.1:${typeof address === "object" && address ? address.port : port}/`;
  console.log(`Serving ${dir} at ${url} (Ctrl+C to stop)`);
  if (command === "open" || values.open) browse(url);
} else if (command === "help" || command === "--help" || command === "-h" || !command) {
  process.stdout.write(HELP);
} else {
  fail(`vitest-report: unknown command "${command}".`);
}
