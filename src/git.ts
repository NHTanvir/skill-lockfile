import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";

/** Runs git with an argument list, never a shell. Returns stdout bytes or throws with git's message. */
export type Git = (args: string[], input?: Buffer) => Buffer;

export const defaultGit: Git = (args, input) => {
  const result = spawnSync("git", args, {
    input,
    maxBuffer: 512 * 1024 * 1024,
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
  });
  if (result.error) throw new Error(`could not run git: ${result.error.message}`);
  if (result.status !== 0) {
    throw new Error(`git ${args[0]} failed: ${result.stderr.toString().trim().split("\n")[0]}`);
  }
  return result.stdout;
};

const SHA = /^[0-9a-f]{40}$/;

export function repoUrl(repo: string): string {
  if (/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) return `https://github.com/${repo}.git`;
  return repo;
}

/** Resolve a branch, tag or commit to a full commit hash. Annotated tags resolve to their commit. */
export function resolveRef(git: Git, repo: string, ref: string): string {
  if (SHA.test(ref)) return ref;
  const url = repoUrl(repo);
  const wanted =
    ref === "" || ref === "HEAD"
      ? ["HEAD"]
      : [`refs/heads/${ref}`, `refs/tags/${ref}`, `refs/tags/${ref}^{}`];
  const out = git(["ls-remote", "--", url, ...wanted]).toString();
  const found = new Map<string, string>();
  for (const line of out.split("\n")) {
    const [sha, name] = line.split("\t");
    if (sha && name) found.set(name, sha);
  }
  const hit =
    found.get("HEAD") ??
    found.get(`refs/heads/${ref}`) ??
    found.get(`refs/tags/${ref}^{}`) ??
    found.get(`refs/tags/${ref}`);
  if (!hit) throw new Error(`${repo}: ref '${ref || "HEAD"}' was not found`);
  return hit;
}

/** A bare repository per source in the cache; the wanted commit is fetched into it once. */
export function ensureCommit(git: Git, cacheDir: string, repo: string, commit: string): string {
  const dir = join(
    cacheDir,
    `${createHash("sha256").update(repoUrl(repo)).digest("hex").slice(0, 32)}.git`,
  );
  mkdirSync(cacheDir, { recursive: true });
  if (!existsSync(join(dir, "HEAD"))) git(["init", "--bare", "--quiet", dir]);
  let present = true;
  try {
    git(["-C", dir, "cat-file", "-e", `${commit}^{commit}`]);
  } catch {
    present = false;
  }
  if (!present) git(["-C", dir, "fetch", "--quiet", "--depth", "1", "--", repoUrl(repo), commit]);
  return dir;
}

export interface TreeFile {
  path: string;
  oid: string;
  executable: boolean;
}

/** Files at or under `path` in a commit. Symlinks and submodules are refused. */
export function listFiles(git: Git, bare: string, commit: string, path: string): TreeFile[] {
  const out = git([
    "-C",
    bare,
    "ls-tree",
    "-r",
    "-z",
    "--full-tree",
    commit,
    "--",
    path,
  ]).toString();
  const files: TreeFile[] = [];
  for (const entry of out.split("\0").filter(Boolean)) {
    const [meta = "", name = ""] = entry.split("\t");
    const [mode = "", type = "", oid = ""] = meta.split(" ");
    if (type === "commit") throw new Error(`${name} is a submodule, which is not supported`);
    if (mode === "120000") throw new Error(`${name} is a symlink, which is not supported`);
    files.push({ path: name, oid, executable: mode === "100755" });
  }
  return files;
}

/** Read exact blob bytes with cat-file, which ignores core.autocrlf and any filters. */
export function readBlobs(git: Git, bare: string, oids: string[]): Map<string, Buffer> {
  const result = new Map<string, Buffer>();
  if (oids.length === 0) return result;
  const out = git(["-C", bare, "cat-file", "--batch"], Buffer.from(`${oids.join("\n")}\n`));
  let offset = 0;
  for (const oid of oids) {
    const end = out.indexOf(0x0a, offset);
    const header = out.subarray(offset, end).toString();
    const [, type, size] = header.split(" ");
    if (type !== "blob") throw new Error(`object ${oid} is not a file (${header})`);
    const length = Number(size);
    result.set(oid, Buffer.from(out.subarray(end + 1, end + 1 + length)));
    offset = end + 1 + length + 1;
  }
  return result;
}
