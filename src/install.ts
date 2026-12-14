import {
  chmodSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import type { Lock } from "./lock.js";
import type { FileDef, Manifest } from "./manifest.js";
import type { Resolution } from "./resolve.js";

export interface InstallContext {
  cwd: string;
  platform: NodeJS.Platform;
  symlink?: (target: string, path: string, type: "dir" | "junction") => void;
}

const rmAny = (path: string): void => {
  if (!existsSyncOrLink(path)) return;
  if (lstatSync(path).isSymbolicLink()) unlinkSync(path);
  else rmSync(path, { recursive: true, force: true });
};

function existsSyncOrLink(path: string): boolean {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
}

/** Resolve a manifest path inside the project and refuse anything that leaves it. */
export function inside(cwd: string, path: string): string {
  const base = resolve(cwd);
  const target = resolve(base, path);
  if (target !== base && !target.startsWith(`${base}/`) && !target.startsWith(`${base}\\`)) {
    throw new Error(`${path} would be written outside the project`);
  }
  return target;
}

/** Write every skill under a staging folder first, then swap them in, so a failure leaves nothing half-done. */
function stageAndSwap(ctx: InstallContext, targetDir: string, resolution: Resolution): void {
  const root = inside(ctx.cwd, targetDir);
  mkdirSync(root, { recursive: true });
  const staging = join(root, `.skill-lockfile-tmp-${process.pid}-${Date.now()}`);
  try {
    for (const [name, payload] of resolution.skills) {
      for (const file of payload.files) {
        const path = join(staging, name, file.path);
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, file.bytes);
        if (file.executable && ctx.platform !== "win32") chmodSync(path, 0o755);
      }
    }
    for (const name of resolution.skills.keys()) {
      const destination = join(root, name);
      rmAny(destination);
      renameSync(join(staging, name), destination);
    }
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

function link(ctx: InstallContext, target: string, path: string): void {
  mkdirSync(dirname(path), { recursive: true });
  rmAny(path);
  const junction = ctx.platform === "win32";
  try {
    (ctx.symlink ?? symlinkSync)(
      junction ? target : relative(dirname(path), target),
      path,
      junction ? "junction" : "dir",
    );
  } catch {
    rmAny(path);
    cpSync(target, path, { recursive: true });
  }
}

function writeFileAtomic(path: string, bytes: Buffer): void {
  mkdirSync(dirname(path), { recursive: true });
  const temp = `${path}.skill-lockfile-tmp`;
  writeFileSync(temp, bytes);
  renameSync(temp, path);
}

export function applyInstall(
  ctx: InstallContext,
  manifest: Manifest,
  resolution: Resolution,
  previous: Lock | null,
): { removed: string[] } {
  for (const target of manifest.targets) stageAndSwap(ctx, target, resolution);
  const first = manifest.targets[0] ?? ".agents/skills";
  for (const mirror of manifest.mirrors) {
    for (const name of resolution.skills.keys()) {
      link(ctx, inside(ctx.cwd, join(first, name)), inside(ctx.cwd, join(mirror, name)));
    }
  }
  for (const [key, bytes] of resolution.singles) {
    const to = findFile(manifest.files, key);
    if (to) writeFileAtomic(inside(ctx.cwd, to), bytes);
  }
  const removed: string[] = [];
  const kept = new Set(resolution.skills.keys());
  const keptFiles = new Set(manifest.files.map((f) => f.to));
  for (const source of Object.values(previous?.sources ?? {})) {
    for (const skill of Object.values(source.skills)) {
      if (kept.has(skill.name)) continue;
      for (const dir of [...manifest.targets, ...manifest.mirrors]) {
        const path = inside(ctx.cwd, join(dir, skill.name));
        if (existsSyncOrLink(path)) {
          rmAny(path);
          removed.push(join(dir, skill.name));
        }
      }
    }
    for (const file of Object.values(source.files)) {
      if (keptFiles.has(file.to)) continue;
      const path = inside(ctx.cwd, file.to);
      if (existsSyncOrLink(path)) {
        rmAny(path);
        removed.push(file.to);
      }
    }
  }
  return { removed };
}

function findFile(files: FileDef[], key: string): string | undefined {
  const index = key.indexOf(":");
  const source = key.slice(0, index);
  const path = key.slice(index + 1);
  return files.find((f) => f.source === source && f.path === path)?.to;
}

export function listFilesIn(dir: string, prefix = ""): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir).sort()) {
    const full = join(dir, entry);
    const relativePath = prefix ? `${prefix}/${entry}` : entry;
    const stat = lstatSync(full);
    if (stat.isDirectory()) out.push(...listFilesIn(full, relativePath));
    else out.push(relativePath);
  }
  return out;
}

export { existsSync };
