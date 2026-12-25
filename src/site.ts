import { existsSync } from "node:fs";
import { copyFile, cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { drawBanner } from "./banner/banner.js";
import { summarize } from "./page/summary.js";
import type { PageConfig, ResolvedOptions } from "./options.js";
import type { BenchmarksReport, Meta, SizesReport, TestsReport } from "./schema.js";

/**
 * The folder with the page template and its assets, next to the built module.
 */
const PAGE_DIR: URL = new URL("./page/", import.meta.url);

/**
 * Escapes text for HTML text and attribute values.
 */
const escapeHtml = (value: unknown): string =>
  String(value).replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

/**
 * JSON that is safe inside a `<script>` element.
 */
const scriptJson = (value: unknown): string => JSON.stringify(value).replace(/</g, "\\u003c");

/**
 * Fills the page template with the title and the page settings.
 */
export const renderTemplate = (template: string, config: PageConfig): string => {
  const title = escapeHtml(config.title);
  const settings = `<script type="application/json" id="report-config">${scriptJson(config)}</script>`;
  // NOTE: Function replacers, so `$&`, `$'` and `` $` `` in user text stay literal.
  return template
    .replaceAll("<!--vitest-report:title-->", () => title)
    .replace("<!--vitest-report:config-->", () => settings);
};

/**
 * A data file of the report folder, or null without it.
 */
const readData = async <T>(outDir: string, name: string): Promise<T | null> => {
  try {
    return JSON.parse(await readFile(join(outDir, `${name}.json`), "utf8")) as T;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
};

/**
 * Writes `banner.svg`, the page's top as one picture, and the same in words as `summary` in
 * `meta.json`. Both come from the data files in the folder, so a run that adds one kind of data
 * keeps what earlier runs said.
 */
const writeBanner = async (outDir: string, config: PageConfig, pageDir: URL): Promise<void> => {
  const known = await readData<Meta>(outDir, "meta");
  // NOTE: What an earlier run said goes first (a merge copies it too), so nothing stale stays when
  // the rest fails.
  const { summary: _, ...meta } = known ?? ({} as Meta);
  if (known?.summary !== undefined)
    await writeFile(join(outDir, "meta.json"), JSON.stringify(meta));
  const [tests, benchmarks, sizes] = await Promise.all([
    readData<TestsReport>(outDir, "tests"),
    readData<BenchmarksReport>(outDir, "benchmarks"),
    readData<SizesReport>(outDir, "sizes"),
  ]);
  const summary = summarize({ config, tests, benchmarks, sizes });
  if (known)
    await writeFile(
      join(outDir, "meta.json"),
      JSON.stringify({ ...meta, summary: summary.sentence })
    );
  const picture = async (name: string): Promise<string> =>
    `data:image/png;base64,${(await readFile(new URL(`assets/${name}.png`, pageDir))).toString("base64")}`;
  const [grain, fleck, fixed, sliding] = await Promise.all(
    ["grain", "fleck", "jaw-a", "jaw-b"].map(picture)
  );
  const pictures = { grain: grain!, fleck: fleck!, "jaw-a": fixed!, "jaw-b": sliding! };
  await writeFile(join(outDir, "banner.svg"), drawBanner(summary, config, known, pictures));
};

/**
 * Writes or refreshes `index.html`, `report.js`, their fonts and pictures, the logo, `sizes.json`
 * and `banner.svg` in the output folder. Data files from other runs are left alone. A configured
 * `sizes` file that doesn't exist is a warning, not an error: the `sizes.json` already in the
 * folder is kept, without one the page has no size section. A banner that can't be drawn is a
 * warning too.
 */
export const writeSite = async (
  options: ResolvedOptions,
  warn: (message: string) => void,
  pageDir: URL = PAGE_DIR
): Promise<void> => {
  const { outDir, page, logoFile, sizes } = options;
  await mkdir(outDir, { recursive: true });
  const template = await readFile(new URL("index.html", pageDir), "utf8");
  await writeFile(join(outDir, "index.html"), renderTemplate(template, page));
  await copyFile(new URL("report.js", pageDir), join(outDir, "report.js"));
  await cp(new URL("assets/", pageDir), join(outDir, "assets"), { recursive: true });
  if (logoFile && page.logo)
    await copyFile(
      logoFile === page.logo.src ? new URL(logoFile, pageDir) : logoFile,
      join(outDir, page.logo.src)
    );
  const sizesJson = join(outDir, "sizes.json");
  if (sizes) {
    try {
      await copyFile(sizes, sizesJson);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      warn(
        `vitest-report: the sizes file ${sizes} doesn't exist (run \`vitest-report size\` first), ${
          existsSync(sizesJson)
            ? "keeping the sizes.json already in the report"
            : "the report has no size section"
        }.`
      );
    }
  } else if (sizes === false) await rm(sizesJson, { force: true });
  try {
    await writeBanner(outDir, page, pageDir);
  } catch (error) {
    // NOTE: The banner of an earlier run would say something this one doesn't, so it goes too.
    await rm(join(outDir, "banner.svg"), { force: true }).catch(() => {});
    warn(
      `vitest-report: the banner couldn't be drawn, the report is complete without it. ${error}`
    );
  }
};
