import { globToRegExp } from "./glob.js";
import type { LayerContent } from "./types.js";

export interface RuleSet {
  /** Repo-relative globs. */
  deny: string[];
  /** Exceptions out of `deny`; they never open anything `deny` does not cover. */
  allow: string[];
}

const anyDepth = (names: string[]) => names.map((name) => `**/${name}`);

export const DEFAULT_DENY: readonly string[] = anyDepth([
  ".env",
  ".env.*",
  "*.env",
  "*.pem",
  "*.key",
  "*.p12",
  "*.pfx",
  "*.keystore",
  "*.jks",
  "id_rsa*",
  "id_ecdsa*",
  "id_ed25519*",
  ".npmrc",
  ".pypirc",
  ".netrc",
  "credentials.json",
  "service-account*.json",
  "*.tfvars",
]);

export const DEFAULT_ALLOW: readonly string[] = anyDepth([
  ".env.example",
  ".env.sample",
  ".env.template",
]);

function fromLayer(layer: string, glob: string): string {
  const rel = glob.replace(/^\/+/, "");
  return layer === "." ? rel : `${layer}/${rel}`;
}

/** The built-in rules (unless the root turns them off) plus every layer's, root first. */
export function ruleSet(contents: LayerContent[]): RuleSet {
  const rootOff = contents.find((c) => c.meta.path === ".")?.permissions.defaults === false;
  const rules: RuleSet = rootOff
    ? { deny: [], allow: [] }
    : { deny: [...DEFAULT_DENY], allow: [...DEFAULT_ALLOW] };
  for (const { meta, permissions } of contents) {
    rules.deny.push(...permissions.deny.map((g) => fromLayer(meta.path, g)));
    rules.allow.push(...permissions.allow.map((g) => fromLayer(meta.path, g)));
  }
  return rules;
}

const matchesAny = (globs: string[], path: string) => globs.some((g) => globToRegExp(g).test(path));

export function isDenied(path: string, rules: RuleSet): boolean {
  return matchesAny(rules.deny, path) && !matchesAny(rules.allow, path);
}

/** A repo path with these in it would be read as a pattern in an absolute deny glob. */
export const hasGlobChars = (path: string) => /[*?[\]{}]/.test(path);

/**
 * For agents where a deny always beats an allow (Claude Code): a deny glob that covers an
 * existing exception is replaced by the files it denies, listed one by one. `files` are the
 * existing files matching any deny glob; `expanded` names the replaced globs.
 */
export function expandForExceptions(
  rules: RuleSet,
  files: string[],
): { globs: string[]; files: string[]; expanded: string[] } {
  const result = { globs: [] as string[], files: [] as string[], expanded: [] as string[] };
  for (const glob of rules.deny) {
    const re = globToRegExp(glob);
    const covered = files.filter((f) => re.test(f));
    if (!covered.some((f) => matchesAny(rules.allow, f))) {
      result.globs.push(glob);
      continue;
    }
    result.expanded.push(glob);
    result.files.push(...covered.filter((f) => isDenied(f, rules)));
  }
  result.files = [...new Set(result.files)].sort();
  return result;
}
