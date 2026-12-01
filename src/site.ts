import { existsSync } from "node:fs";
import { copyFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { PageConfig, ResolvedOptions } from "./options.js";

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
 * Writes or refreshes `index.html`, `report.js`, the logo and `sizes.json` in the output folder.
 * Data files from other runs are left alone. A configured `sizes` file that doesn't exist is a
 * warning, not an error: the `sizes.json` already in the folder is kept, without one the page has
 * no size section.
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
};
