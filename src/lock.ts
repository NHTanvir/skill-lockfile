import type { Manifest } from "./manifest.js";
import { folderName } from "./manifest.js";

export interface LockedSkill {
  name: string;
  commit: string;
  integrity: string;
  files: Record<string, string>;
}

export interface LockedFile {
  to: string;
  commit: string;
  integrity: string;
}

export interface LockedSource {
  repo: string;
  ref: string;
  skills: Record<string, LockedSkill>;
  files: Record<string, LockedFile>;
}

export interface Lock {
  lockfileVersion: 1;
  sources: Record<string, LockedSource>;
}

export class LockError extends Error {}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([k, v]) => [k, sortKeys(v)]),
    );
  }
  return value;
}

/** Stable key order and a trailing newline, so a rewrite is byte-identical. */
export function serializeLock(lock: Lock): string {
  return `${JSON.stringify(sortKeys(lock), null, 2)}\n`;
}

export function parseLock(text: string): Lock {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (error) {
    throw new LockError(`skills-lock.json is not valid JSON: ${(error as Error).message}`);
  }
  const lock = data as Lock;
  if (lock?.lockfileVersion !== 1 || typeof lock.sources !== "object") {
    throw new LockError("skills-lock.json has an unsupported format (expected lockfileVersion 1)");
  }
  return lock;
}

/** What differs between the manifest and the lock; empty means the lock is current. */
export function diffManifestLock(manifest: Manifest, lock: Lock): string[] {
  const problems: string[] = [];
  const wanted = new Set<string>();
  for (const [name, def] of Object.entries(manifest.sources)) {
    const locked = lock.sources[name];
    const used =
      manifest.skills.some((s) => s.source === name) ||
      manifest.files.some((f) => f.source === name);
    if (!used) continue;
    if (!locked) {
      problems.push(`source '${name}' is not in the lock`);
      continue;
    }
    if (locked.repo !== def.repo || locked.ref !== def.ref) {
      problems.push(
        `source '${name}' changed (${locked.repo}@${locked.ref} in the lock, ${def.repo}@${def.ref} in skills.json)`,
      );
    }
  }
  for (const skill of manifest.skills) {
    wanted.add(`${skill.source}:${skill.path}`);
    if (!lock.sources[skill.source]?.skills[skill.path])
      problems.push(`skill ${skill.path} (${skill.source}) is not in the lock`);
  }
  for (const file of manifest.files) {
    wanted.add(`${file.source}:${file.path}`);
    const locked = lock.sources[file.source]?.files[file.path];
    if (!locked) problems.push(`file ${file.path} (${file.source}) is not in the lock`);
    else if (locked.to !== file.to)
      problems.push(`file ${file.path} now goes to ${file.to}, the lock has ${locked.to}`);
  }
  for (const [name, source] of Object.entries(lock.sources)) {
    for (const path of [...Object.keys(source.skills), ...Object.keys(source.files)]) {
      if (!wanted.has(`${name}:${path}`))
        problems.push(`${path} (${name}) is in the lock but not in skills.json`);
    }
  }
  return problems;
}

export const installedName = (path: string): string => folderName(path);
