import { existsSync } from "node:fs";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { resolveOptions } from "../../src/options.js";
import { writeSite } from "../../src/site.js";

const PAGE = new URL("../../src/page/", import.meta.url);

describe("writeSite", () => {
  let dir: string;
  let pageDir: URL;
  let outDir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "vitest-report-site-"));
    outDir = join(dir, "out");
    await cp(PAGE, join(dir, "page"), { recursive: true });
    // NOTE: The page's script is built, its content doesn't matter here.
    await writeFile(join(dir, "page", "report.js"), "");
    pageDir = pathToFileURL(`${join(dir, "page")}/`);
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));
  const write = async () => {
    const warnings: string[] = [];
    const options = resolveOptions({ title: "mine", outDir, logo: false }, dir, {});
    await writeSite(options, (message) => warnings.push(message), pageDir);
    return warnings;
  };
  const meta = { schema: "vitest-report/meta", version: 1, runs: {}, node: "v24.0.0" };

  test("writes the banner, and its sentence into meta.json beside what was there", async () => {
    await write();
    await writeFile(join(outDir, "meta.json"), JSON.stringify(meta));
    expect(await write()).toEqual([]);
    expect(await readFile(join(outDir, "banner.svg"), "utf8")).toContain("mine: no results");
    expect(JSON.parse(await readFile(join(outDir, "meta.json"), "utf8"))).toEqual({
      ...meta,
      summary: "mine: no results",
    });
  });

  test("a banner that can't be drawn warns, and an old one doesn't stay", async () => {
    await write();
    expect(existsSync(join(outDir, "banner.svg"))).toBe(true);
    await rm(join(dir, "page", "assets", "grain.png"));
    const warnings = await write();
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("the banner couldn't be drawn");
    expect(existsSync(join(outDir, "banner.svg"))).toBe(false);
    expect(existsSync(join(outDir, "index.html"))).toBe(true);
  });

  test("damaged data doesn't fail the run either, and leaves no old sentence", async () => {
    await write();
    await writeFile(join(outDir, "meta.json"), JSON.stringify({ ...meta, summary: "old" }));
    await writeFile(join(outDir, "tests.json"), "{nope");
    expect(await write()).toHaveLength(1);
    expect(JSON.parse(await readFile(join(outDir, "meta.json"), "utf8"))).toEqual(meta);
    expect(existsSync(join(outDir, "banner.svg"))).toBe(false);
    expect(existsSync(join(outDir, "index.html"))).toBe(true);
  });
});
