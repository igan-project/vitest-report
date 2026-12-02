import { execFileSync } from "node:child_process";
import { SCHEMA_VERSION, type Meta } from "./schema.js";

// NOTE: The first variable that is set wins. GitHub Actions' `GITHUB_HEAD_REF` is the pull
// request's branch, `GITHUB_REF_NAME` would be the merge ref there.
const SHA = [
  "GITHUB_SHA",
  "CIRCLE_SHA1",
  "CI_COMMIT_SHA",
  "BUILDKITE_COMMIT",
  "TRAVIS_COMMIT",
  "BITBUCKET_COMMIT",
  "DRONE_COMMIT_SHA",
  "VERCEL_GIT_COMMIT_SHA",
  "COMMIT_REF",
];
const BRANCH = [
  "GITHUB_HEAD_REF",
  "GITHUB_REF_NAME",
  "CIRCLE_BRANCH",
  "CI_COMMIT_REF_NAME",
  "BUILDKITE_BRANCH",
  "TRAVIS_BRANCH",
  "BITBUCKET_BRANCH",
  "DRONE_BRANCH",
  "VERCEL_GIT_COMMIT_REF",
  "BRANCH",
];

const fromEnv = (env: NodeJS.ProcessEnv, names: string[]): string | undefined =>
  names.map((name) => env[name]).find(Boolean);

const git = (root: string, ...args: string[]): string | undefined => {
  try {
    return (
      execFileSync("git", args, {
        cwd: root,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      }).trim() || undefined
    );
  } catch {
    return undefined;
  }
};

/**
 * Builds `meta.json`, keeping the other kind of run's time from the previous one.
 */
export const collectMeta = ({
  root,
  vitest,
  kinds,
  previous,
  env = process.env,
  date = new Date(),
}: {
  root: string;
  vitest: string;
  kinds: ReadonlyArray<"tests" | "benchmarks" | "profiles">;
  previous?: Partial<Meta> | null;
  env?: NodeJS.ProcessEnv;
  date?: Date;
}): Meta => {
  const sha = fromEnv(env, SHA) ?? git(root, "rev-parse", "HEAD");
  const branch = fromEnv(env, BRANCH) ?? git(root, "rev-parse", "--abbrev-ref", "HEAD");
  const runs: Meta["runs"] = { ...previous?.runs };
  for (const kind of kinds) runs[kind] = date.toISOString();
  return {
    schema: "vitest-report/meta",
    version: SCHEMA_VERSION,
    ...(sha ? { sha } : {}),
    ...(branch && branch !== "HEAD" ? { branch } : {}),
    date: date.toISOString(),
    runs,
    node: process.version,
    vitest,
  };
};
