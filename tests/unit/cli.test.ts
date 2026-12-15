import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// NOTE: Runs the built CLI, `pnpm test` builds first.
const cli = fileURLToPath(new URL("../../dist/cli.js", import.meta.url));
const run = (...args: string[]) =>
  spawnSync(process.execPath, [cli, ...args], { encoding: "utf8" });

describe("cli", () => {
  it.each([
    ["no command", []],
    ["help", ["help"]],
    ["--help", ["--help"]],
    ["-h", ["-h"]],
    ["size --help", ["size", "--help"]],
    ["size -h", ["size", "-h"]],
    ["merge --help", ["merge", "--help"]],
    ["serve --help", ["serve", "--help"]],
    ["open --help", ["open", "--help"]],
  ])("prints the usage for %s", (_, args) => {
    const { status, stdout, stderr } = run(...args);

    expect(status).toBe(0);
    expect(stdout).toContain("Usage: vitest-report <command> [options]");
    expect(stderr).toBe("");
  });

  it("explains an unknown option instead of throwing", () => {
    const { status, stderr } = run("size", "--nope");

    expect(status).toBe(1);
    expect(stderr).toMatch(/^vitest-report: Unknown option '--nope'/);
    expect(stderr).toContain("Usage: vitest-report <command> [options]");
    expect(stderr).not.toMatch(/\bat \S+ \(/);
  });

  it("explains a missing bundle path", () => {
    const { status, stderr } = run("size");

    expect(status).toBe(1);
    expect(stderr).toMatch(/^vitest-report size: missing the bundle path\./);
  });

  it("explains missing merge arguments", () => {
    expect(run("merge", "--out", "x").stderr).toMatch(
      /^vitest-report merge: missing the report folders/
    );
    expect(run("merge", "a").stderr).toMatch(/^vitest-report merge: missing --out/);
    const { status, stderr } = run("merge", "/nowhere/report", "--out", "/nowhere/out");
    expect(status).toBe(1);
    expect(stderr).toMatch(/^vitest-report merge: \/nowhere\/report doesn't exist\./);
  });
});
