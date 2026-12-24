import { defineConfig } from "tsdown";

export default defineConfig([
  {
    entry: ["src/index.ts", "src/size.ts", "src/cli.ts", "src/schema.ts", "src/profiler.ts"],
    platform: "node",
    fixedExtension: false,
    deps: {
      neverBundle: true,
    },
    copy: [
      { from: "src/page/index.html", to: "dist/page" },
      { from: "src/page/igan-banner.png", to: "dist/page" },
      { from: "src/page/assets", to: "dist/page" },
    ],
  },
  {
    // NOTE: The page's script, served next to index.html. Minified, as every report carries a copy.
    // The Node files aren't, so a stack trace in a test run points at readable code.
    entry: { "page/report": "src/page/report.ts" },
    platform: "browser",
    dts: false,
    minify: true,
    clean: false,
  },
]);
