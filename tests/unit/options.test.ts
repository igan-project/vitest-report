import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { profilingEnv } from "../../src/profile.js";
import { IGAN_THEME, repositoryUrl, resolveOptions, safeHref } from "../../src/options.js";

const project = (pkg: object) => {
  const root = mkdtempSync(join(tmpdir(), "vitest-report-"));
  writeFileSync(join(root, "package.json"), JSON.stringify(pkg));
  return root;
};

describe("repositoryUrl", () => {
  test.each([
    ["github:owner/repo", "https://github.com/owner/repo"],
    ["owner/repo", "https://github.com/owner/repo"],
    ["gitlab:owner/repo", "https://gitlab.com/owner/repo"],
    ["git+https://github.com/owner/repo.git", "https://github.com/owner/repo"],
    ["git@github.com:owner/repo.git", "https://github.com/owner/repo"],
    ["git+ssh://git@github.com/owner/repo.git", "https://github.com/owner/repo"],
  ])("%s", (input, url) => {
    expect(repositoryUrl(input)).toBe(url);
    expect(repositoryUrl({ url: input })).toBe(url);
  });

  test("returns null without a usable URL", () => {
    expect(repositoryUrl(undefined)).toBeNull();
    expect(repositoryUrl("file:../x")).toBeNull();
  });
});

describe("safeHref", () => {
  test("keeps web, mail and relative links, drops other schemes", () => {
    for (const href of [
      "https://a.b/c",
      "http://a",
      "mailto:a@b.c",
      "./html/",
      "html/",
      "#x",
      "/abs",
    ])
      expect(safeHref(href)).toBe(href);
    for (const href of ["javascript:alert(1)", "data:text/html,x", " JavaScript:alert(1)"])
      expect(safeHref(href)).toBeNull();
  });
});

describe("resolveOptions", () => {
  test("defaults to package.json's name, the igan theme and the igan banner", () => {
    const root = project({ name: "my-lib", repository: "github:me/my-lib" });
    const { outDir, page, logoFile, sizes } = resolveOptions({}, root, {});
    expect(outDir).toBe(join(root, "vitest-report"));
    expect(sizes).toBeUndefined();
    expect(logoFile).toBe("igan-banner.png");
    expect(page).toMatchObject({
      title: "my-lib",
      subject: "my-lib",
      theme: IGAN_THEME,
      repository: "https://github.com/me/my-lib",
      logo: { src: "igan-banner.png", alt: "igan", href: "https://github.com/igan-project" },
      footer: "my-lib test, benchmark and size report.",
      vitestHtml: null,
      links: [],
    });
    expect(page.descriptions.tests).toMatch(/one test/);
  });

  test("the floor is off unless named", () => {
    const root = project({ name: "my-lib" });
    expect(resolveOptions({}, root, {}).page.floor).toBeNull();
    expect(resolveOptions({ floor: "" }, root, {}).page.floor).toBeNull();
    expect(resolveOptions({ floor: "baseline" }, root, {}).page.floor).toBe("baseline");
  });

  test("without package.json falls back to generic values and GitHub Actions' repository", () => {
    const root = mkdtempSync(join(tmpdir(), "vitest-report-"));
    const { page } = resolveOptions({}, root, { GITHUB_REPOSITORY: "o/r" });
    expect(page).toMatchObject({
      title: "Vitest report",
      subject: null,
      repository: "https://github.com/o/r",
    });
  });

  test("applies every option", () => {
    const root = project({ name: "my-lib" });
    const { outDir, page, logoFile, sizes } = resolveOptions(
      {
        outDir: "site",
        title: "My Lib",
        subject: "mine",
        theme: { accent: "#0055dd" },
        logo: "assets/Logo.SVG",
        logoHref: "https://example.com",
        links: [
          { label: "Docs", href: "https://example.com/docs" },
          { label: "Bad", href: "javascript:alert(1)" },
        ],
        repository: "https://example.com/repo",
        footer: "Made by me.",
        sizes: "out/sizes.json",
        vitestHtml: "./html/",
        descriptions: { tests: "Custom." },
      },
      root,
      {}
    );
    expect(outDir).toBe(join(root, "site"));
    expect(sizes).toBe(join(root, "out/sizes.json"));
    expect(logoFile).toBe(join(root, "assets/Logo.SVG"));
    expect(page).toMatchObject({
      title: "My Lib",
      subject: "mine",
      theme: { ...IGAN_THEME, accent: "#0055dd", highlight: "#0055dd", highlightDark: "#0055dd" },
      logo: { src: "logo.svg", alt: "My Lib", href: "https://example.com" },
      links: [{ label: "Docs", href: "https://example.com/docs" }],
      repository: "https://example.com/repo",
      footer: "Made by me.",
      vitestHtml: "./html/",
    });
    expect(page.descriptions.tests).toBe("Custom.");
    expect(page.descriptions.size).toMatch(/^Every byte of the minified bundle/);
  });

  test("a custom accent sets the highlights unless they're given", () => {
    const root = project({});
    const theme = (value: object) => resolveOptions({ theme: value }, root, {}).page.theme;
    expect(theme({ accent: "#00f", accentShade: "#00a" })).toMatchObject({
      highlight: "#00a",
      highlightDark: "#00f",
    });
    expect(theme({ accent: "#00f", highlight: "#111", highlightDark: "#eee" })).toMatchObject({
      highlight: "#111",
      highlightDark: "#eee",
    });
    expect(theme({ bandText: "#fff" })).toEqual({ ...IGAN_THEME, bandText: "#fff" });
  });

  test("turns the logo, the subject and the size section off", () => {
    const root = project({ name: "my-lib" });
    const resolved = resolveOptions({ logo: false, subject: false, sizes: false }, root, {});
    expect(resolved.logoFile).toBeNull();
    expect(resolved.page.logo).toBeNull();
    expect(resolved.page.subject).toBeNull();
    expect(resolved.sizes).toBe(false);
  });
});

describe("profilingEnv", () => {
  test("is on when VITEST_REPORT_PROFILE is set, except to 0, false or no", () => {
    expect(profilingEnv({})).toBe(false);
    expect(profilingEnv({ VITEST_REPORT_PROFILE: "1" })).toBe(true);
    expect(profilingEnv({ VITEST_REPORT_PROFILE: "true" })).toBe(true);
    for (const off of ["", "0", "false", "No"])
      expect(profilingEnv({ VITEST_REPORT_PROFILE: off })).toBe(false);
  });
});
