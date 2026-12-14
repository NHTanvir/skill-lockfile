import { ensureCommit, type Git, listFiles, readBlobs, resolveRef } from "./git.js";
import { hashBytes, integrityOf } from "./integrity.js";
import type { Lock, LockedSkill, LockedSource } from "./lock.js";
import { folderName, type Manifest } from "./manifest.js";

export interface Payload {
  files: { path: string; bytes: Buffer; executable: boolean }[];
}

export interface Resolution {
  lock: Lock;
  /** File bytes per skill folder name, ready to write. */
  skills: Map<string, Payload>;
  /** File bytes per `source:path` for single-file entries. */
  singles: Map<string, Buffer>;
}

export interface ResolveOptions {
  git: Git;
  cacheDir: string;
  /** Skill or file paths (as `source:path`) to look up again even if the lock has them. */
  refresh?: Set<string>;
}

export class ResolveError extends Error {}

/** Turn the manifest (and an optional earlier lock) into a complete lock plus the bytes to install. */
export function resolve(
  manifest: Manifest,
  previous: Lock | null,
  options: ResolveOptions,
): Resolution {
  const { git, cacheDir } = options;
  const refreshed = options.refresh ?? new Set<string>();
  const heads = new Map<string, string>();
  const headOf = (name: string): string => {
    const def = manifest.sources[name];
    if (!def) throw new ResolveError(`unknown source '${name}'`);
    let commit = heads.get(name);
    if (!commit) {
      commit = resolveRef(git, def.repo, def.ref);
      heads.set(name, commit);
    }
    return commit;
  };
  const sources: Record<string, LockedSource> = {};
  const skills = new Map<string, Payload>();
  const singles = new Map<string, Buffer>();
  const names = new Map<string, string>();
  const entryOf = (name: string): LockedSource => {
    const def = manifest.sources[name];
    if (!def) throw new ResolveError(`unknown source '${name}'`);
    let entry = sources[name];
    if (!entry) {
      entry = { repo: def.repo, ref: def.ref, skills: {}, files: {} };
      sources[name] = entry;
    }
    return entry;
  };
  const reusable = (name: string): LockedSource | undefined => {
    const old = previous?.sources[name];
    const def = manifest.sources[name];
    return old && def && old.repo === def.repo && old.ref === def.ref ? old : undefined;
  };

  for (const skill of manifest.skills) {
    const name = folderName(skill.path);
    const clash = names.get(name);
    if (clash)
      throw new ResolveError(
        `${skill.path} and ${clash} would both install to a folder named '${name}'`,
      );
    names.set(name, skill.path);
    const old = reusable(skill.source)?.skills[skill.path];
    const key = `${skill.source}:${skill.path}`;
    const commit = old && !refreshed.has(key) ? old.commit : headOf(skill.source);
    const def = manifest.sources[skill.source];
    if (!def) throw new ResolveError(`unknown source '${skill.source}'`);
    const bare = ensureCommit(git, cacheDir, def.repo, commit);
    const tree = listFiles(git, bare, commit, skill.path);
    if (!tree.some((f) => f.path === `${skill.path}/SKILL.md`)) {
      throw new ResolveError(`${skill.path} in ${def.repo}@${commit.slice(0, 7)} has no SKILL.md`);
    }
    const blobs = readBlobs(
      git,
      bare,
      tree.map((f) => f.oid),
    );
    const files = tree.map((f) => ({
      path: f.path.slice(skill.path.length + 1),
      bytes: blobs.get(f.oid) as Buffer,
      executable: f.executable,
    }));
    const integrity = integrityOf(files);
    if (old && old.commit === commit && old.integrity !== integrity) {
      throw new ResolveError(
        `integrity mismatch for ${skill.path}: the lock expects ${old.integrity} but commit ${commit.slice(0, 7)} now has ${integrity}`,
      );
    }
    const locked: LockedSkill = {
      name,
      commit,
      integrity,
      files: Object.fromEntries(files.map((f) => [f.path, hashBytes(f.bytes)])),
    };
    entryOf(skill.source).skills[skill.path] = locked;
    skills.set(name, { files });
  }

  for (const file of manifest.files) {
    const old = reusable(file.source)?.files[file.path];
    const key = `${file.source}:${file.path}`;
    const commit = old && !refreshed.has(key) ? old.commit : headOf(file.source);
    const def = manifest.sources[file.source];
    if (!def) throw new ResolveError(`unknown source '${file.source}'`);
    const bare = ensureCommit(git, cacheDir, def.repo, commit);
    const tree = listFiles(git, bare, commit, file.path);
    const found = tree.find((f) => f.path === file.path);
    if (!found)
      throw new ResolveError(`${file.path} was not found in ${def.repo}@${commit.slice(0, 7)}`);
    const bytes = readBlobs(git, bare, [found.oid]).get(found.oid) as Buffer;
    const integrity = hashBytes(bytes);
    if (old && old.commit === commit && old.integrity !== integrity) {
      throw new ResolveError(
        `integrity mismatch for ${file.path}: the lock expects ${old.integrity}`,
      );
    }
    entryOf(file.source).files[file.path] = { to: file.to, commit, integrity };
    singles.set(key, bytes);
  }
  return { lock: { lockfileVersion: 1, sources }, skills, singles };
}
