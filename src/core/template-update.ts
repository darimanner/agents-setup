import { readFileSync } from "node:fs";
import { checkPath } from "./apply.js";
import { layerPrefix } from "./load.js";
import { sha256 } from "./stable.js";
import { OWN, statForWrite, type Template } from "./template.js";
import { mergeable, planEntries, templateEntries } from "./yaml-merge.js";

/** A template item of `.agents/manifest.yaml`, as `add` and `init` wrote it. */
export interface RecordedTemplate {
  name: string;
  source: string;
  ref?: string;
  version?: string;
  into?: string;
  /** Template-relative path -> hash of the content the template wrote. */
  files: Record<string, string>;
  /** `<template path>#<entry>` -> hash of the merged entry the template brought. */
  entries?: Record<string, string>;
}

/** Paths are project paths. */
export type Action =
  | { kind: "write"; path: string; data: Buffer; mode: number }
  | { kind: "delete"; path: string }
  | { kind: "edit"; path: string; text: string };

export interface Conflict {
  path: string;
  message: string;
  current?: string;
  incoming?: string;
  /** What `--force` does for this conflict. */
  force?: Action;
}

export interface UpdatePlan {
  actions: Action[];
  conflicts: Conflict[];
  /** The manifest's new `files`, by template-relative path. */
  files: Record<string, string>;
  /** The manifest's new `entries`. */
  entries: Record<string, string>;
  /** Project paths that already match the new version. */
  unchanged: string[];
  /** `files` and `entries` as they are once `--force` has applied the conflicts' force actions. */
  forced: { files: Record<string, string>; entries: Record<string, string> };
}

type Found = { kind: "absent" } | { kind: "file"; data: Buffer } | { kind: "other" };

function find(full: string): Found {
  const stat = statForWrite(full);
  if (stat === undefined) return { kind: "absent" };
  if (stat === null || !stat.isFile()) return { kind: "other" };
  return { kind: "file", data: readFileSync(full) };
}

/**
 * Decides what bringing `next`, a newer version of the template `recorded`, into the project
 * would do; writes nothing. A file is replaced only when its hash still matches what the
 * template wrote, so an edit of the project's is never lost. Throws UnsafePathError for a
 * path whose parent folder links outside the project.
 */
export function planUpdate(root: string, recorded: RecordedTemplate, next: Template): UpdatePlan {
  const plan: UpdatePlan = {
    actions: [],
    conflicts: [],
    files: {},
    entries: {},
    unchanged: [],
    forced: { files: {}, entries: {} },
  };
  const prefix = layerPrefix(recorded.into ?? ".");

  /** A mergeable file the project has: its entries are compared one by one, not the file. */
  const mergeEntries = (path: string, project: string, current: Buffer, incoming: string) => {
    const own = Object.fromEntries(
      Object.entries(recorded.entries ?? {}).filter(([key]) => key.startsWith(`${path}#`)),
    );
    const merged = planEntries(path, current.toString("utf8"), incoming, own);
    if (merged.text !== undefined)
      plan.actions.push({ kind: "edit", path: project, text: merged.text });
    const force: Action | undefined =
      merged.forcedText === undefined
        ? undefined
        : { kind: "edit", path: project, text: merged.forcedText };
    for (const { message } of merged.conflicts) {
      plan.conflicts.push({ path: project, message, ...(force && { force }) });
    }
    Object.assign(plan.entries, merged.hashes);
  };

  for (const [path, file] of Object.entries(next.files)) {
    const project = prefix + path;
    const found = find(checkPath(root, project, []));
    const incoming = sha256(file.data);
    const old = recorded.files[path];
    const write: Action = { kind: "write", path: project, data: file.data, mode: file.mode };
    const conflict = (message: string) => {
      plan.conflicts.push({
        path: project,
        message,
        ...(found.kind === "file" && { current: found.data.toString("utf8") }),
        incoming: file.data.toString("utf8"),
        force: write,
      });
      if (old !== undefined) plan.files[path] = old;
    };

    if (mergeable(path) && found.kind === "file") {
      mergeEntries(path, project, found.data, file.data.toString("utf8"));
      plan.files[path] = incoming;
    } else if (found.kind === "other") {
      plan.conflicts.push({ path: project, message: "exists but is not a regular file" });
      if (old !== undefined) plan.files[path] = old;
    } else if (OWN.test(path)) {
      // The project's own description of a layer: written when missing, never replaced.
      if (found.kind === "absent") {
        plan.actions.push(write);
        plan.files[path] = incoming;
      }
    } else if (found.kind === "absent") {
      if (old === undefined) {
        plan.actions.push(write);
        plan.files[path] = incoming;
        if (mergeable(path)) Object.assign(plan.entries, templateEntries({ [path]: file }));
      } else {
        conflict("deleted in the project");
      }
    } else if (sha256(found.data) === incoming) {
      plan.unchanged.push(project);
      plan.files[path] = incoming;
    } else if (old !== undefined && sha256(found.data) === old) {
      plan.actions.push(write);
      plan.files[path] = incoming;
    } else {
      conflict(
        old === undefined
          ? "exists with other content"
          : "edited in the project, so the template's new version was not applied",
      );
    }
  }

  for (const [path, old] of Object.entries(recorded.files)) {
    if (Object.hasOwn(next.files, path)) continue;
    const project = prefix + path;
    const found = find(checkPath(root, project, []));
    const remove: Action = { kind: "delete", path: project };
    if (mergeable(path)) {
      // The file stays, since it may hold the project's own entries; the template's go.
      const before = plan.conflicts.length;
      if (found.kind === "file") mergeEntries(path, project, found.data, "");
      // While an entry is in conflict the file stays recorded, or the next run would not look.
      if (plan.conflicts.length > before) plan.files[path] = old;
    } else if (found.kind === "file" && sha256(found.data) === old) {
      plan.actions.push(remove);
    } else if (found.kind === "file") {
      plan.conflicts.push({
        path: project,
        message: "removed from the template but edited here",
        current: found.data.toString("utf8"),
        force: remove,
      });
      plan.files[path] = old;
    } else if (found.kind === "other") {
      plan.conflicts.push({ path: project, message: "exists but is not a regular file" });
      plan.files[path] = old;
    }
  }

  // What the manifest records once `--force` has applied every conflict that has a force action.
  const forcible = new Set(plan.conflicts.filter((c) => c.force).map((c) => c.path));
  const stuck = new Set(plan.conflicts.filter((c) => !c.force).map((c) => c.path));
  plan.forced = { files: { ...plan.files }, entries: { ...plan.entries } };
  for (const [path, file] of Object.entries(next.files)) {
    if (!forcible.has(prefix + path) || stuck.has(prefix + path)) continue;
    plan.forced.files[path] = sha256(file.data);
    if (!mergeable(path)) continue;
    for (const key of Object.keys(plan.forced.entries)) {
      if (key.startsWith(`${path}#`)) delete plan.forced.entries[key];
    }
    Object.assign(plan.forced.entries, templateEntries({ [path]: file }));
  }
  // A file the template removed is gone from the record once `--force` has dealt with it.
  for (const path of Object.keys(recorded.files)) {
    if (Object.hasOwn(next.files, path)) continue;
    if (!forcible.has(prefix + path) || stuck.has(prefix + path)) continue;
    delete plan.forced.files[path];
    for (const key of Object.keys(plan.forced.entries)) {
      if (key.startsWith(`${path}#`)) delete plan.forced.entries[key];
    }
  }
  return plan;
}
