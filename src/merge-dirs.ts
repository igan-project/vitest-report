import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { mergeMeta, mergeProfiles, mergeRunReports } from "./merge.js";
import { resolveOptions, type PageConfig, type ResolvedOptions } from "./options.js";
import type { BenchmarksReport, Meta, ProfilesReport, TestsReport } from "./schema.js";
import { writeSite } from "./site.js";

/**
 * A problem with the folders to merge: a folder or data file that is missing, or one that can't be
 * read. The message is for the user.
 */
export class MergeError extends Error {}

const DATA = ["tests", "benchmarks", "profiles"] as const;

/**
 * Reads `<name>.json` of a report folder, `null` when there is none. Invalid JSON or another
 * `schema` is an error: a half-read report must not be merged silently.
 */
const readReport = async <T extends { schema: string }>(
  dir: string,
  name: string,
  files: boolean
): Promise<T | null> => {
  const path = join(dir, `${name}.json`);
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw new MergeError(`${path}: ${(error as Error).message}`);
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (error) {
    throw new MergeError(`${path} is not valid JSON (${(error as Error).message}).`);
  }
  const report = json as Partial<T> & { files?: unknown };
  if (report?.schema !== `vitest-report/${name}`)
    throw new MergeError(
      `${path} has the schema ${JSON.stringify(report?.schema)}, expected "vitest-report/${name}".`
    );
  if (files && !Array.isArray(report.files)) throw new MergeError(`${path} has no files list.`);
  return report as T;
};

/**
 * The page settings embedded in a report folder's `index.html`, if it has any.
 */
const readPageConfig = async (dir: string): Promise<PageConfig | null> => {
  try {
    const html = await readFile(join(dir, "index.html"), "utf8");
    const json = html.match(/<script type="application\/json" id="report-config">(.*?)<\/script>/s);
    const config = json && (JSON.parse(json[1] as string) as Partial<PageConfig> | null);
    return config && typeof config.title === "string" ? (config as PageConfig) : null;
  } catch {
    return null;
  }
};

/**
 * Merges report folders into one complete report folder. `out` may be one of `dirs`. Later folders
 * win where they have the same file. The page is the first folder's that has one.
 *
 * @returns The kinds of data the merged report has.
 */
export const mergeDirs = async (
  dirs: ReadonlyArray<string>,
  out: string,
  warn: (message: string) => void = console.warn,
  pageDir?: URL
): Promise<string[]> => {
  const inputs = dirs.map((dir) => resolve(dir));
  for (const dir of inputs) if (!existsSync(dir)) throw new MergeError(`${dir} doesn't exist.`);
  const outDir = resolve(out);

  const tests: TestsReport[] = [];
  const benchmarks: BenchmarksReport[] = [];
  const profiles: ProfilesReport[] = [];
  const metas: Meta[] = [];
  const sources: string[] = [];
  const read = await Promise.all(
    inputs.map(async (dir) => ({
      dir,
      t: await readReport<TestsReport>(dir, "tests", true),
      b: await readReport<BenchmarksReport>(dir, "benchmarks", true),
      p: await readReport<ProfilesReport>(dir, "profiles", true),
      m: await readReport<Meta>(dir, "meta", false),
    }))
  );
  for (const { dir, t, b, p, m } of read) {
    if (t) tests.push(t);
    if (b) benchmarks.push(b);
    if (p) profiles.push(p);
    if (m) metas.push(m);
    if (t || b || p) sources.push(dir);
    else warn(`vitest-report merge: ${dir} has no data files.`);
  }
  if (!sources.length)
    throw new MergeError(`none of the folders has tests.json, benchmarks.json or profiles.json.`);

  // NOTE: Everything is read and merged before anything is written, so a bad input leaves `out`
  // (maybe one of the inputs) as it was.
  const written: [string, unknown][] = [];
  if (tests.length) written.push(["tests", mergeRunReports(tests as [TestsReport])]);
  if (benchmarks.length)
    written.push(["benchmarks", mergeRunReports(benchmarks as [BenchmarksReport])]);
  if (profiles.length) written.push(["profiles", mergeProfiles(profiles as [ProfilesReport])]);
  if (metas.length) written.push(["meta", mergeMeta(metas as [Meta])]);

  const pages = await Promise.all(
    inputs.map(async (dir) => ({ dir, found: await readPageConfig(dir) }))
  );
  const first = pages.find(({ found }) => found);
  const config = first?.found ?? null;
  const configDir = first?.dir ?? "";
  const fallback = resolveOptions({ outDir: out }, process.cwd());
  const page = config ?? fallback.page;
  const logo = page.logo && join(configDir, page.logo.src);
  // NOTE: A `sizes.json` already in `out` stays, otherwise the last input's is copied.
  const sizes = existsSync(join(outDir, "sizes.json"))
    ? undefined
    : inputs.findLast((dir) => existsSync(join(dir, "sizes.json")));
  const options: ResolvedOptions = {
    outDir,
    logoFile: !page.logo
      ? null
      : config
        ? basename(page.logo.src) === page.logo.src && page.logo.src === "igan-banner.png"
          ? page.logo.src
          : logo && existsSync(logo)
            ? logo
            : null
        : fallback.logoFile,
    sizes: sizes ? join(sizes, "sizes.json") : undefined,
    page,
  };

  await mkdir(outDir, { recursive: true });
  await Promise.all(
    written.map(([name, report]) => writeFile(join(outDir, `${name}.json`), JSON.stringify(report)))
  );
  await writeSite(options, warn, pageDir);
  return DATA.filter((name) => written.some(([kind]) => kind === name));
};
