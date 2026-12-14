import { existsSync, lstatSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { inside, listFilesIn } from "./install.js";
import { hashBytes, integrityOf } from "./integrity.js";
import { diffManifestLock, type Lock } from "./lock.js";
import type { Manifest } from "./manifest.js";

export interface Problem {
  kind: "missing" | "modified" | "lock-out-of-date" | "mirror";
  name: string;
  where: string;
  changed: string[];
  added: string[];
  removed: string[];
  note?: string;
}

export interface Report {
  ok: boolean;
  checked: number;
  problems: Problem[];
}

const problem = (
  kind: Problem["kind"],
  name: string,
  where: string,
  extra: Partial<Problem> = {},
): Problem => ({
  kind,
  name,
  where,
  changed: [],
  added: [],
  removed: [],
  ...extra,
});

function readFolder(dir: string): { path: string; bytes: Buffer }[] {
  return listFilesIn(dir).map((path) => ({ path, bytes: readFileSync(join(dir, path)) }));
}

/** Recompute every installed skill's integrity and list changed, added and removed files. */
export function verify(cwd: string, manifest: Manifest, lock: Lock): Report {
  const problems: Problem[] = [];
  let checked = 0;
  for (const note of diffManifestLock(manifest, lock)) {
    problems.push(problem("lock-out-of-date", "skills-lock.json", "skills.json", { note }));
  }
  for (const source of Object.values(lock.sources)) {
    for (const skill of Object.values(source.skills)) {
      for (const target of manifest.targets) {
        checked++;
        const folder = inside(cwd, join(target, skill.name));
        if (!existsSync(folder)) {
          problems.push(problem("missing", skill.name, join(target, skill.name)));
          continue;
        }
        const files = readFolder(folder);
        if (integrityOf(files) === skill.integrity) continue;
        const actual = new Map(files.map((f) => [f.path, hashBytes(f.bytes)]));
        const expected = new Map(Object.entries(skill.files));
        problems.push(
          problem("modified", skill.name, join(target, skill.name), {
            changed: [...expected.keys()]
              .filter((p) => actual.has(p) && actual.get(p) !== expected.get(p))
              .sort(),
            added: [...actual.keys()].filter((p) => !expected.has(p)).sort(),
            removed: [...expected.keys()].filter((p) => !actual.has(p)).sort(),
          }),
        );
      }
      for (const mirror of manifest.mirrors) {
        const path = inside(cwd, join(mirror, skill.name));
        const canonical = inside(cwd, join(manifest.targets[0] ?? ".agents/skills", skill.name));
        let issue: string | undefined;
        try {
          if (lstatSync(path).isSymbolicLink()) {
            if (realpathSync(path) !== realpathSync(canonical))
              issue = "link points somewhere else";
          } else if (integrityOf(readFolder(path)) !== skill.integrity)
            issue = "copy differs from the lock";
        } catch {
          issue = "missing or broken link";
        }
        if (issue)
          problems.push(problem("mirror", skill.name, join(mirror, skill.name), { note: issue }));
      }
    }
    for (const file of Object.values(source.files)) {
      checked++;
      const path = inside(cwd, file.to);
      if (!existsSync(path)) problems.push(problem("missing", file.to, file.to));
      else if (hashBytes(readFileSync(path)) !== file.integrity) {
        problems.push(problem("modified", file.to, file.to, { changed: [file.to] }));
      }
    }
  }
  return { ok: problems.length === 0, checked, problems };
}
