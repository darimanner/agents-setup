import { describe, expect, it } from "vitest";
import { expandBraces } from "../src/core/glob.js";

describe("expandBraces", () => {
  it("expands one choice", () => {
    expect(expandBraces("src/**/*.{ts,tsx}")).toEqual(["src/**/*.ts", "src/**/*.tsx"]);
  });

  it("expands nested choices", () => {
    expect(expandBraces("{a,{b,c}}/x")).toEqual(["a/x", "b/x", "c/x"]);
  });

  it("expands several choices in one glob", () => {
    expect(expandBraces("{a,b}/{c,d}")).toEqual(["a/c", "a/d", "b/c", "b/d"]);
  });

  it("leaves a glob without braces", () => {
    expect(expandBraces("src/**/*.ts")).toEqual(["src/**/*.ts"]);
  });

  it("leaves an unbalanced brace", () => {
    expect(expandBraces("src/{a,b")).toEqual(["src/{a,b"]);
    expect(expandBraces("src/a}")).toEqual(["src/a}"]);
  });
});
