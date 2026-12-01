import { test } from "vitest";

throw new Error("This test file fails to load <on purpose>");

test("never collected", () => {});
