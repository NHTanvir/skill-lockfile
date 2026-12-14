import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { Context } from "../src/commands.js";
import { defaultGit, type Git } from "../src/git.js";
import type { Io } from "../src/run.js";

export const tmp = (): string => mkdtempSync(join(tmpdir(), "slf-test-"));

export function put(path: string, content: string | Buffer): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
}

export const read = (path: string): string => readFileSync(path, "utf8");
export const skillMd = (name: string, extra = ""): string =>
  `---\nname: ${name}\ndescription: Does a thing.\n---\n# ${name}\n${extra}`;

const run = (dir: string, ...args: string[]): string =>
  execFileSync(
    "git",
    [
      "-C",
      dir,
      "-c",
      "user.name=t",
      "-c",
      "user.email=t@example.com",
      "-c",
      "core.autocrlf=false",
      ...args,
    ],
    {
      encoding: "utf8",
    },
  ).trim();

export interface Repo {
  dir: string;
  url: string;
  sha: string;
}

export function makeRepo(files: Record<string, string | Buffer>, executable: string[] = []): Repo {
  const dir = join(tmp(), "repo");
  mkdirSync(dir, { recursive: true });
  run(dir, "init", "-q", "-b", "main");
  run(dir, "config", "uploadpack.allowAnySHA1InWant", "true");
  return commit({ dir, url: `file://${dir}`, sha: "" }, files, executable);
}

export function commit(
  repo: Repo,
  files: Record<string, string | Buffer>,
  executable: string[] = [],
  remove: string[] = [],
): Repo {
  for (const [path, content] of Object.entries(files)) put(join(repo.dir, path), content);
  for (const path of executable) chmodSync(join(repo.dir, path), 0o755);
  for (const path of remove) run(repo.dir, "rm", "-q", "-f", path);
  run(repo.dir, "add", "-A");
  run(repo.dir, "commit", "-q", "-m", "change");
  return { ...repo, sha: run(repo.dir, "rev-parse", "HEAD") };
}

export const tag = (repo: Repo, name: string, annotated = false): void => {
  if (annotated) run(repo.dir, "tag", "-a", name, "-m", name);
  else run(repo.dir, "tag", name);
};

export function project(manifest: unknown, git: Git = defaultGit): { cwd: string; ctx: Context } {
  const cwd = tmp();
  if (manifest !== undefined) put(join(cwd, "skills.json"), JSON.stringify(manifest, null, 2));
  return { cwd, ctx: { cwd, cacheDir: join(tmp(), "cache"), git, platform: process.platform } };
}

export const manifestFor = (
  repo: Repo,
  skills: string[],
  extra: Record<string, unknown> = {},
  ref = "main",
): Record<string, unknown> => ({
  targets: [".agents/skills"],
  sources: { demo: { repo: repo.url, ref } },
  skills: skills.map((path) => ({ source: "demo", path })),
  ...extra,
});

export function io(ctx: Context): { io: Io; out: string[]; err: string[] } {
  const out: string[] = [];
  const err: string[] = [];
  return { io: { out: (t) => out.push(t), err: (t) => err.push(t), ctx }, out, err };
}

export const withConfig =
  (...config: string[]): Git =>
  (args, input) =>
    defaultGit([...config.flatMap((c) => ["-c", c]), ...args], input);
