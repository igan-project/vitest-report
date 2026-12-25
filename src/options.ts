import { readFileSync } from "node:fs";
import { extname, resolve } from "node:path";

/**
 * Colors for the page, as any CSS color. Each one has a default from igan's brand.
 */
export interface ThemeOptions {
  /**
   * The subject and its bundle size, in the top, the chart, the bars and the treemap. A color too
   * light or too dark to see on the page is shown darker or lighter. Default `"#dd0055"`.
   */
  accent?: string;
  /**
   * A darker accent for small text: the default for `highlight` when `accent` is set too. Default
   * `"#c2004a"`.
   */
  accentShade?: string;
  /**
   * The subject's name in tables and lists in light mode. Default `"#c2004a"`.
   */
  highlight?: string;
  /**
   * The accent and the subject's name in dark mode. Default `"#ff3d85"`.
   */
  highlightDark?: string;
  /**
   * Has no effect: the page no longer has text on the accent. Kept so configurations stay valid.
   * Default `"#000000"`.
   */
  bandText?: string;
}

/**
 * A link shown at the foot of the page.
 */
export interface ReportLink {
  label: string;
  /**
   * An `http(s):`, `mailto:` or relative URL; other schemes are dropped.
   */
  href: string;
}

/**
 * Options for {@link vitestReport}. All are optional.
 */
export interface VitestReportOptions {
  /**
   * The folder the page and its data files are written to, relative to the Vitest root. Test runs
   * and benchmark runs into the same folder build one page.
   *
   * @default "vitest-report"
   */
  outDir?: string;
  /**
   * The page title, shown in the bar.
   *
   * @default The `name` in the root package.json, or "Vitest report".
   */
  title?: string;
  /**
   * The `bench()` name to compare against the others, e.g. `"yugajs"` when benchmarks are written
   * as `bench("yugajs", …)`, `bench("dayjs", …)`. Its rows are highlighted and every scenario says
   * how much faster or slower it is than the fastest other one. `false` compares nothing.
   *
   * A task named after the subject with something in brackets, e.g. `"yugajs (fr)"`, is the subject
   * in another setting. It is shown, but it is never an opponent: a benchmark with no other library
   * isn't counted.
   *
   * @default The `name` in the root package.json.
   */
  subject?: string | false;
  /**
   * The `bench()` name of the task that measures the harness's own cost, e.g. `"baseline"` for
   * `bench("baseline", () => {})`: an empty function run the same way as the others. A scenario
   * with a task of this name is compared by net time per operation (`1 / hz` minus the floor's),
   * the floor row is labeled "harness floor", and the page says "At the harness floor" when every
   * task is within noise of it. The task must be the fastest in its scenario or within noise of it,
   * otherwise it is an ordinary task. Off by default: a task named `baseline` is an ordinary task
   * unless named here.
   *
   * @default Not set, every scenario is compared by `hz`.
   */
  floor?: string;
  /**
   * Colors, as CSS variables. Light and dark mode both follow them.
   */
  theme?: ThemeOptions;
  /**
   * An image for the footer, as a path relative to the Vitest root, or `false` for none.
   *
   * @default The igan banner, shipped with this package.
   */
  logo?: string | false;
  /**
   * Where the footer logo links to.
   *
   * @default "https://github.com/igan-project" for the igan banner, none for your own logo.
   */
  logoHref?: string;
  /**
   * Alternative text for the logo. Default `"igan"` for the banner, otherwise the title.
   */
  logoAlt?: string;
  /**
   * Extra links shown at the foot of the page.
   */
  links?: ReportLink[];
  /**
   * The repository's web URL, used to link commits and the footer's source link.
   *
   * @default From `repository` in the root package.json, or GitHub Actions' environment.
   */
  repository?: string;
  /**
   * The footer text.
   *
   * @default "<title> test, benchmark and size report."
   */
  footer?: string;
  /**
   * A `sizes.json` written by `vitest-report size`, relative to the Vitest root, copied into the
   * report on every run. If the file doesn't exist the reporter warns and keeps a `sizes.json`
   * already in `outDir` (without one the page has no size section). `false` removes the size
   * section even if `outDir` has a `sizes.json`. Left out, a `sizes.json` already in `outDir` is
   * kept and shown.
   */
  sizes?: string | false;
  /**
   * A link to a Vitest HTML report (`--reporter=html`), e.g. `"./html/"`.
   */
  vitestHtml?: string;
  /**
   * The paragraphs under each section heading. Defaults describe the charts generically.
   */
  descriptions?: { tests?: string; benchmarks?: string; size?: string };
}

/**
 * The defaults for {@link ThemeOptions}: igan's brand.
 */
export const IGAN_THEME: Required<ThemeOptions> = {
  accent: "#dd0055",
  accentShade: "#c2004a",
  highlight: "#c2004a",
  highlightDark: "#ff3d85",
  bandText: "#000000",
};

/**
 * The settings the page reads, embedded in `index.html`.
 */
export interface PageConfig {
  title: string;
  subject: string | null;
  floor: string | null;
  theme: Required<ThemeOptions>;
  logo: { src: string; alt: string; href: string | null } | null;
  links: ReportLink[];
  repository: string | null;
  footer: string;
  vitestHtml: string | null;
  descriptions: { tests: string; benchmarks: string; size: string };
}

/**
 * Options resolved against the Vitest root.
 */
export interface ResolvedOptions {
  outDir: string;
  /**
   * The logo's source file, or `null` for none.
   */
  logoFile: string | null;
  sizes: string | false | undefined;
  page: PageConfig;
}

/**
 * The igan banner shipped in this package, next to the page template.
 */
const BANNER = "igan-banner.png";

const DESCRIPTIONS = {
  tests:
    "Every block is one test file, as wide as its tests. Open a folder, then a file, to see each test.",
  benchmarks: "Operations per second, higher is better.",
  size: "Every byte of the minified bundle, by the file and declaration that produced it. Area is bytes.",
};

interface PackageJson {
  name?: string;
  repository?: string | { url?: string };
}

const readPackage = (root: string): PackageJson => {
  try {
    return JSON.parse(readFileSync(resolve(root, "package.json"), "utf8")) as PackageJson;
  } catch {
    return {};
  }
};

/**
 * Turns package.json's `repository` (`"github:owner/repo"`, `"owner/repo"`,
 * `"git+https://github.com/owner/repo.git"`, `"git@github.com:owner/repo.git"`) into a web URL.
 */
export const repositoryUrl = (repository: PackageJson["repository"]): string | null => {
  const raw = typeof repository === "string" ? repository : repository?.url;
  if (!raw) return null;
  const shorthand = raw.match(/^(?:(github|gitlab|bitbucket):)?([\w.-]+\/[\w.-]+)$/);
  if (shorthand) {
    const host =
      shorthand[1] === "gitlab"
        ? "gitlab.com"
        : shorthand[1] === "bitbucket"
          ? "bitbucket.org"
          : "github.com";
    return `https://${host}/${shorthand[2]}`;
  }
  const url = raw
    .replace(/^git\+/, "")
    .replace(/^git@([^:]+):/, "https://$1/")
    .replace(/^(?:git|ssh):\/\/(?:git@)?/, "https://")
    .replace(/\.git$/, "");
  return /^https?:\/\//.test(url) ? url : null;
};

/**
 * Keeps `http(s):`, `mailto:` and relative URLs, drops anything else (e.g. `javascript:`).
 */
export const safeHref = (href: string): string | null =>
  /^(?:https?:|mailto:|[./#?]|[^:/?#]+(?:[/?#]|$))/i.test(href.trim()) ? href.trim() : null;

/**
 * Fills in the theme. A custom accent without highlights also sets them: the shade (or the accent)
 * in light mode and the accent in dark mode, so links and the subject's rows match it.
 */
const themeOf = (theme: ThemeOptions = {}): Required<ThemeOptions> => ({
  ...IGAN_THEME,
  ...(theme.accent
    ? { highlight: theme.accentShade ?? theme.accent, highlightDark: theme.accent }
    : {}),
  ...Object.fromEntries(Object.entries(theme).filter(([, value]) => value !== undefined)),
});

/**
 * Resolves {@link VitestReportOptions} against the Vitest root and its package.json.
 */
export const resolveOptions = (
  options: VitestReportOptions = {},
  root: string = process.cwd(),
  env: NodeJS.ProcessEnv = process.env
): ResolvedOptions => {
  const pkg = readPackage(root);
  const title = options.title ?? pkg.name ?? "Vitest report";
  const repository =
    (options.repository && safeHref(options.repository)) ||
    repositoryUrl(pkg.repository) ||
    (env["GITHUB_REPOSITORY"]
      ? `${env["GITHUB_SERVER_URL"] ?? "https://github.com"}/${env["GITHUB_REPOSITORY"]}`
      : null);

  let logoFile: string | null = null;
  let logo: PageConfig["logo"] = null;
  if (options.logo !== false) {
    const own = options.logo !== undefined;
    logoFile = own ? resolve(root, options.logo as string) : BANNER;
    logo = {
      src: own ? `logo${extname(logoFile).toLowerCase()}` : BANNER,
      alt: options.logoAlt ?? (own ? title : "igan"),
      href: options.logoHref
        ? safeHref(options.logoHref)
        : own
          ? null
          : "https://github.com/igan-project",
    };
  }

  return {
    outDir: resolve(root, options.outDir ?? "vitest-report"),
    logoFile,
    sizes: typeof options.sizes === "string" ? resolve(root, options.sizes) : options.sizes,
    page: {
      title,
      subject: options.subject === false ? null : (options.subject ?? pkg.name ?? null),
      floor: options.floor || null,
      theme: themeOf(options.theme),
      logo,
      links: (options.links ?? []).flatMap(({ label, href }) => {
        const safe = safeHref(href);
        return safe ? [{ label: String(label), href: safe }] : [];
      }),
      repository,
      footer: options.footer ?? `${title} test, benchmark and size report.`,
      vitestHtml: options.vitestHtml ? safeHref(options.vitestHtml) : null,
      descriptions: { ...DESCRIPTIONS, ...options.descriptions },
    },
  };
};
