import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Git, repoUrl, resolveRef } from "./git.js";
import { applyInstall, type InstallContext } from "./install.js";
import { diffManifestLock, type Lock, LockError, parseLock, serializeLock } from "./lock.js";
import {
  folderName,
  type Manifest,
  ManifestError,
  parseManifest,
  safeRelative,
  serializeManifest,
} from "./manifest.js";
import { resolve } from "./resolve.js";
import { type Report, verify as verifyInstalled } from "./verify.js";

export interface Context extends InstallContext {
  git: Git;
  cacheDir: string;
}

const MANIFEST = "skills.json";
const LOCK = "skills-lock.json";

export class UserError extends Error {}

export function readManifest(ctx: Context): Manifest {
  const path = join(ctx.cwd, MANIFEST);
  if (!existsSync(path)) throw new UserError("skills.json was not found; run: skill-lockfile init");
  return parseManifest(readFileSync(path, "utf8"));
}

export function readLock(ctx: Context): Lock | null {
  const path = join(ctx.cwd, LOCK);
  return existsSync(path) ? parseLock(readFileSync(path, "utf8")) : null;
}

const writeManifest = (ctx: Context, manifest: Manifest): void =>
  writeFileSync(join(ctx.cwd, MANIFEST), serializeManifest(manifest));

function writeLockIfChanged(ctx: Context, lock: Lock): boolean {
  const path = join(ctx.cwd, LOCK);
  const next = serializeLock(lock);
  if (existsSync(path) && readFileSync(path, "utf8") === next) return false;
  writeFileSync(path, next);
  return true;
}

export function init(ctx: Context): void {
  if (existsSync(join(ctx.cwd, MANIFEST))) throw new UserError("skills.json already exists");
  writeManifest(ctx, {
    targets: [".agents/skills"],
    mirrors: [],
    sources: {},
    skills: [],
    files: [],
  });
}

export interface InstallResult {
  installed: string[];
  removed: string[];
  lockWritten: boolean;
}

export function install(
  ctx: Context,
  options: { frozen?: boolean; refresh?: Set<string> } = {},
): InstallResult {
  const manifest = readManifest(ctx);
  const previous = readLock(ctx);
  if (options.frozen) {
    if (!previous) throw new UserError("skills-lock.json is missing; run: skill-lockfile install");
    const problems = diffManifestLock(manifest, previous);
    if (problems.length) {
      throw new UserError(
        `skills-lock.json is out of date:\n  - ${problems.join("\n  - ")}\nRun: skill-lockfile install`,
      );
    }
  }
  const resolution = resolve(manifest, previous, {
    git: ctx.git,
    cacheDir: ctx.cacheDir,
    refresh: options.refresh,
  });
  const { removed } = applyInstall(ctx, manifest, resolution, previous);
  const lockWritten = options.frozen ? false : writeLockIfChanged(ctx, resolution.lock);
  return { installed: [...resolution.skills.keys()], removed, lockWritten };
}

const slug = (text: string): string =>
  text.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "");

export function add(ctx: Context, repoOrSource: string, path: string, ref?: string): InstallResult {
  if (!safeRelative(path))
    throw new UserError(`'${path}' must be a relative path inside the repository`);
  const manifest = readManifest(ctx);
  let name = repoOrSource in manifest.sources ? repoOrSource : undefined;
  if (!name) {
    const wanted = ref ?? "HEAD";
    name = Object.entries(manifest.sources).find(
      ([, s]) => s.repo === repoOrSource && s.ref === wanted,
    )?.[0];
    if (!name) {
      const base =
        slug(repoOrSource.replace(/^https?:\/\/[^/]+\//, "").replace(/\.git$/, "")) || "source";
      let candidate = base;
      for (let n = 2; candidate in manifest.sources; n++) candidate = `${base}-${n}`;
      name = candidate;
      manifest.sources[name] = { repo: repoOrSource, ref: wanted };
    }
  }
  if (manifest.skills.some((s) => s.source === name && s.path === path)) {
    throw new UserError(`${path} is already in skills.json`);
  }
  manifest.skills.push({ source: name, path });
  writeManifest(ctx, manifest);
  try {
    return install(ctx, { refresh: new Set([`${name}:${path}`]) });
  } catch (error) {
    manifest.skills.pop();
    writeManifest(ctx, manifest);
    throw error;
  }
}

export function remove(ctx: Context, target: string): InstallResult {
  const manifest = readManifest(ctx);
  const index = manifest.skills.findIndex(
    (s) => s.path === target || folderName(s.path) === target,
  );
  if (index < 0) throw new UserError(`'${target}' is not in skills.json`);
  manifest.skills.splice(index, 1);
  writeManifest(ctx, manifest);
  return install(ctx);
}

export function update(ctx: Context, name?: string): InstallResult {
  const manifest = readManifest(ctx);
  const refresh = new Set<string>();
  for (const skill of manifest.skills) {
    if (!name || skill.path === name || folderName(skill.path) === name)
      refresh.add(`${skill.source}:${skill.path}`);
  }
  for (const file of manifest.files) {
    if (!name || file.path === name || file.to === name) refresh.add(`${file.source}:${file.path}`);
  }
  if (name && refresh.size === 0) throw new UserError(`'${name}' is not in skills.json`);
  return install(ctx, { refresh });
}

export interface Outdated {
  name: string;
  source: string;
  current: string;
  latest: string;
}

export function outdated(ctx: Context): Outdated[] {
  const manifest = readManifest(ctx);
  const lock = readLock(ctx);
  if (!lock) throw new UserError("skills-lock.json is missing; run: skill-lockfile install");
  const latest = new Map<string, string>();
  const result: Outdated[] = [];
  for (const [source, entry] of Object.entries(lock.sources)) {
    const def = manifest.sources[source];
    if (!def) continue;
    const head = latest.get(source) ?? resolveRef(ctx.git, repoUrl(def.repo), def.ref);
    latest.set(source, head);
    for (const skill of Object.values(entry.skills)) {
      if (skill.commit !== head)
        result.push({ name: skill.name, source, current: skill.commit, latest: head });
    }
    for (const [path, file] of Object.entries(entry.files)) {
      if (file.commit !== head)
        result.push({ name: path, source, current: file.commit, latest: head });
    }
  }
  return result;
}

export function verify(ctx: Context): Report {
  const manifest = readManifest(ctx);
  const lock = readLock(ctx);
  if (!lock) throw new UserError("skills-lock.json is missing; run: skill-lockfile install");
  return verifyInstalled(ctx.cwd, manifest, lock);
}

export function list(
  ctx: Context,
): { source: string; path: string; name: string; commit: string }[] {
  const lock = readLock(ctx);
  const manifest = readManifest(ctx);
  return manifest.skills.map((s) => {
    const locked = lock?.sources[s.source]?.skills[s.path];
    return {
      source: s.source,
      path: s.path,
      name: folderName(s.path),
      commit: locked?.commit ?? "(not locked)",
    };
  });
}

export { LockError, ManifestError };
