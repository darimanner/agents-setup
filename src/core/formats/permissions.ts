import type { Diagnostic, LayerPermissions } from "../types.js";
import { error, isRecord, isStringList, parseYamlFile, unknownKeys } from "./common.js";

export function parsePermissions(
  layer: string,
  file: string,
  text: string,
): { permissions: LayerPermissions; diagnostics: Diagnostic[] } {
  const permissions: LayerPermissions = { deny: [], allow: [] };
  const { data, diagnostic } = parseYamlFile(file, text);
  if (diagnostic) return { permissions, diagnostics: [diagnostic] };
  if (!isRecord(data)) return { permissions, diagnostics: [error(file, "Must be a mapping")] };
  const diagnostics = unknownKeys(file, data, ["defaults", "read"]);

  if (data.defaults !== undefined) {
    if (layer !== ".") diagnostics.push(error(file, "defaults belongs in the root layer"));
    else if (typeof data.defaults !== "boolean") {
      diagnostics.push(error(file, "defaults must be true or false"));
    } else permissions.defaults = data.defaults;
  }

  const read = data.read;
  if (read === undefined || read === null) return { permissions, diagnostics };
  if (!isRecord(read)) {
    return { permissions, diagnostics: [...diagnostics, error(file, "read must be a mapping")] };
  }
  for (const kind of ["deny", "allow"] as const) {
    const globs = read[kind];
    if (globs === undefined || globs === null) continue;
    if (!isStringList(globs) || globs.some((g) => g.trim() === "" || g.split("/").includes(".."))) {
      diagnostics.push(error(file, `read.${kind} must be a list of globs`));
      continue;
    }
    const braced = globs.find((g) => /[{}]/.test(g));
    if (braced !== undefined) {
      diagnostics.push(
        error(file, `read.${kind}: ${braced} uses braces; write one glob per pattern instead`),
      );
      continue;
    }
    // Git pathspecs and agent rule syntaxes read these as classes or negation; our matcher does not.
    const special = globs.find((g) => /[[\]]/.test(g) || g.startsWith("!"));
    if (special !== undefined) {
      diagnostics.push(
        error(file, `read.${kind}: ${special} uses [ ] or a leading !; list the files instead`),
      );
      continue;
    }
    permissions[kind] = globs.map((g) => (g.endsWith("/") ? `${g}**` : g));
  }
  diagnostics.push(...unknownKeys(file, read, ["deny", "allow"], "read"));
  return { permissions, diagnostics };
}
