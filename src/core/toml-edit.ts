import { parse, stringify } from "smol-toml";
import { stableStringify } from "./stable.js";
import type { YamlEdit } from "./yaml-edit.js";

const headerOf = (line: string) => /^\s*\[\[\s*([A-Za-z0-9_-]+)\s*\]\]\s*(#.*)?$/.exec(line)?.[1];
const isContent = (line: string) => line.trim() !== "" && !line.trim().startsWith("#");

/**
 * Edits the items of top-level arrays of tables (`[[hooks]]`) as text, so the rest of a TOML
 * file keeps its comments and layout. Returns undefined for any other edit, or when the result
 * would not parse to `expected`, the document the edits should produce.
 */
export function editTomlItems(
  text: string,
  edits: YamlEdit[],
  marker: string,
  expected: Record<string, unknown>,
): string | undefined {
  const lines = text.split("\n");
  for (const edit of edits) {
    const name = edit.key[0];
    if (edit.key.length !== 1 || name === undefined) return undefined;
    const starts = lines.flatMap((line, i) => (headerOf(line) === name ? [i] : []));
    let remove: number[] = [];
    let replace: [number, unknown][] = [];
    let append: unknown[] = [];
    if (edit.kind === "set") {
      if (!Array.isArray(edit.value) || starts.length > 0) return undefined;
      append = edit.value;
    } else if (edit.kind === "delete") {
      remove = starts.map((_, i) => i);
    } else {
      ({ remove, replace, append } = edit);
    }
    const render = (value: unknown) => [
      `# ${marker}`,
      ...stringify({ [name]: [value] })
        .trimEnd()
        .split("\n"),
    ];
    // From the bottom up, so the line numbers of earlier items hold.
    const changes: [number, unknown][] = [
      ...remove.map((i): [number, unknown] => [i, undefined]),
      ...replace,
    ].sort((a, b) => b[0] - a[0]);
    for (const [index, value] of changes) {
      const start = starts[index];
      if (start === undefined) return undefined;
      // The item ends at its last key: comments before the next table belong to that table.
      let end = start + 1;
      for (let i = start + 1; i < lines.length && !lines[i]?.trim().startsWith("["); i++) {
        if (isContent(lines[i] ?? "")) end = i + 1;
      }
      let from = lines[start - 1]?.trim() === `# ${marker}` ? start - 1 : start;
      if (value === undefined && from > 0 && lines[from - 1]?.trim() === "") from--;
      lines.splice(from, end - from, ...(value === undefined ? [] : render(value)));
    }
    for (const value of append) {
      while (lines.at(-1) === "") lines.pop();
      lines.push(...(lines.length > 0 ? [""] : []), ...render(value), "");
    }
  }
  const out = lines.join("\n");
  try {
    return stableStringify(parse(out)) === stableStringify(expected) ? out : undefined;
  } catch {
    return undefined;
  }
}
