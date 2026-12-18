/** `src/*.{ts,tsx}` -> `src/*.ts`, `src/*.tsx`, for agents that split globs at commas. */
export function expandBraces(glob: string): string[] {
  const open = glob.indexOf("{");
  if (open === -1) return [glob];
  // The first `{` pairs with the `}` that brings depth back to zero; commas at depth 1 split.
  let depth = 0;
  let start = open + 1;
  const choices: string[] = [];
  for (let i = open; i < glob.length; i++) {
    const c = glob[i];
    if (c === "{") depth++;
    else if (c === "}" && --depth === 0) {
      choices.push(glob.slice(start, i));
      const head = glob.slice(0, open);
      const tails = expandBraces(glob.slice(i + 1));
      return choices.flatMap((choice) =>
        expandBraces(choice).flatMap((part) => tails.map((tail) => head + part + tail)),
      );
    } else if (c === "," && depth === 1) {
      choices.push(glob.slice(start, i));
      start = i + 1;
    }
  }
  return [glob];
}

/**
 * Glob to RegExp for repo-relative POSIX paths: `**` and a slash match zero or more folders, `*` and
 * `?` stay inside one segment, `{a,b}` is a choice. The hook runner embeds this function's
 * source, so it must not use anything outside its own body.
 */
export function globToRegExp(glob: string): RegExp {
  let out = "";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i] as string;
    if (c === "*" && glob[i + 1] === "*") {
      if (glob[i + 2] === "/") {
        out += "(?:.*/)?";
        i += 2;
      } else {
        out += ".*";
        i += 1;
      }
    } else if (c === "*") out += "[^/]*";
    else if (c === "?") out += "[^/]";
    else if (c === "{") out += "(?:";
    else if (c === "}") out += ")";
    else if (c === ",") out += "|";
    else out += c.replace(/[.+^$()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${out}$`);
}
