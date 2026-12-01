import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { serve } from "../../src/serve.js";

const parent = mkdtempSync(join(tmpdir(), "vitest-report-serve-"));
const dir = join(parent, "site");
let server: Awaited<ReturnType<typeof serve>>;
let base: string;

const get = (path: string) => fetch(`${base}${path}`, { signal: AbortSignal.timeout(5000) });

beforeAll(async () => {
  mkdirSync(dir);
  writeFileSync(join(dir, "index.html"), "<p>report</p>");
  writeFileSync(join(parent, "secret.txt"), "secret");
  server = await serve(dir, 0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => new Promise<void>((done) => server.close(() => done())));

describe("serve", () => {
  test("serves the folder's files", async () => {
    const response = await get("/");
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(await response.text()).toBe("<p>report</p>");
  });

  test("answers 400 to a malformed percent-escape and stays up", async () => {
    expect((await get("/%E0")).status).toBe(400);
    expect((await get("/%")).status).toBe(400);
    expect((await get("/index.html")).status).toBe(200);
  });

  test("refuses paths outside the folder and stays up", async () => {
    // NOTE: An escaped slash survives URL parsing, so the server sees the `..` itself.
    const up = "..%2f";
    const traversal = await get(`/${up}secret.txt`);
    expect(traversal.status).toBe(403);
    expect(await traversal.text()).not.toContain("secret");
    expect((await get(`/%2e%2e%2f${up}secret.txt`)).status).not.toBe(200);
    expect((await get("/missing.json")).status).toBe(404);
    expect((await get("/index.html")).status).toBe(200);
  });
});
