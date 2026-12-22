import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { ADAPTERS } from "../src/adapters/index.js";

const form = parse(
  readFileSync(join(import.meta.dirname, "../.github/ISSUE_TEMPLATE/bug_report.yml"), "utf8"),
);
const options = (id: string): string[] =>
  form.body.find((field: { id?: string }) => field.id === id).attributes.options;

describe("the bug report form", () => {
  it("offers every agent with an adapter", () => {
    const names = Object.values(ADAPTERS).map((adapter) => adapter.name);
    expect(options("agent")).toEqual([...names, "Other (agent mode)"]);
  });

  it("offers every supported operating system", () => {
    expect(options("os")).toEqual(["macOS", "Linux", "Windows", "Other"]);
  });
});
