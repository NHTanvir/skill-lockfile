import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { defaultGit, ensureCommit, listFiles, readBlobs, resolveRef } from "../src/git.js";
import { hashBytes, integrityOf } from "../src/integrity.js";
import { diffManifestLock, type Lock, parseLock, serializeLock } from "../src/lock.js";
import { ManifestError, parseManifest, safeRelative, serializeManifest } from "../src/manifest.js";
import { commit, makeRepo, skillMd, tag, tmp } from "./helpers.js";

describe("manifest", () => {
  const good = {
    sources: { a: { repo: "o/r", ref: "main" } },
    skills: [{ source: "a", path: "skills/x" }],
  };

  test("manifest schema errors name the field", () => {
    const cases: [unknown, RegExp][] = [
      [
        { ...good, skills: [{ source: "zzz", path: "skills/x" }] },
        /skills\[0\]\.source must name an entry in sources/,
      ],
      [
        { ...good, skills: [{ source: "a", path: "../x" }] },
        /skills\[0\]\.path must be a relative path/,
      ],
      [
        { ...good, sources: { a: { repo: "nope" } } },
        /sources\.a\.repo must be owner\/repo or a git URL/,
      ],
      [{ ...good, sources: { a: { repo: "o/r", ref: "--evil" } } }, /sources\.a\.ref/],
      [{ ...good, targets: ["/abs"] }, /targets must be a list of relative folder paths/],
      [{ ...good, targets: [] }, /targets must name at least one folder/],
      [{ ...good, mirrors: ["../x"] }, /mirrors must be a list/],
      [
        { ...good, files: [{ source: "a", path: "R.md", to: "../x" }] },
        /files\[0\]\.to must be a relative path inside the project/,
      ],
      [{ ...good, files: "x" }, /files must be a list/],
      [[], /must be a JSON object/],
    ];
    for (const [value, message] of cases) {
      expect(() => parseManifest(JSON.stringify(value))).toThrow(ManifestError);
      expect(() => parseManifest(JSON.stringify(value))).toThrow(message);
    }
    expect(() => parseManifest("{oops")).toThrow(/not valid JSON/);
  });

  test("defaults and round trip", () => {
    const manifest = parseManifest(JSON.stringify(good));
    expect(manifest.targets).toEqual([".agents/skills"]);
    expect(manifest.sources.a).toEqual({ repo: "o/r", ref: "main" });
    expect(parseManifest(serializeManifest(manifest))).toEqual(manifest);
    expect(parseManifest(JSON.stringify({ sources: { a: { repo: "o/r" } } })).sources.a?.ref).toBe(
      "HEAD",
    );
  });

  test("safeRelative", () => {
    for (const ok of ["a", "a/b", ".agents/skills"]) expect(safeRelative(ok)).toBe(true);
    for (const bad of ["", "/a", "a/../b", "a//b", "..", "C:\\x", "a\\b", 3, undefined])
      expect(safeRelative(bad)).toBe(false);
  });
});

describe("lock", () => {
  const lock: Lock = {
    lockfileVersion: 1,
    sources: {
      b: { repo: "o/b", ref: "main", skills: {}, files: {} },
      a: {
        repo: "o/a",
        ref: "main",
        skills: {
          "skills/z": {
            name: "z",
            commit: "1".repeat(40),
            integrity: "sha256-x",
            files: { "SKILL.md": "sha256-y", "a.md": "sha256-w" },
          },
        },
        files: {},
      },
    },
  };

  test("lock roundtrip stable order: a rewrite is byte-identical", () => {
    const text = serializeLock(lock);
    expect(serializeLock(parseLock(text))).toBe(text);
    expect(text.indexOf('"a"')).toBeLessThan(text.indexOf('"b"'));
    expect(text.endsWith("\n")).toBe(true);
    const shuffled: Lock = {
      lockfileVersion: 1,
      sources: { a: lock.sources.a as never, b: lock.sources.b as never },
    };
    expect(serializeLock(shuffled)).toBe(text);
  });

  test("rejects other formats", () => {
    expect(() => parseLock("[]")).toThrow(/unsupported format/);
    expect(() => parseLock('{"lockfileVersion":2,"sources":{}}')).toThrow(/unsupported format/);
    expect(() => parseLock("{")).toThrow(/not valid JSON/);
  });

  test("diff reports what changed", () => {
    const manifest = parseManifest(
      JSON.stringify({
        sources: { a: { repo: "o/a", ref: "v2" }, b: { repo: "o/b", ref: "main" } },
        skills: [
          { source: "a", path: "skills/z" },
          { source: "b", path: "skills/new" },
        ],
      }),
    );
    const problems = diffManifestLock(manifest, lock).join("\n");
    expect(problems).toContain("source 'a' changed");
    expect(problems).toContain("skill skills/new (b) is not in the lock");
    const none = parseManifest(
      JSON.stringify({
        sources: { a: { repo: "o/a", ref: "main" } },
        skills: [{ source: "a", path: "skills/z" }],
      }),
    );
    expect(diffManifestLock(none, lock)).toEqual([]);
    const empty = parseManifest(JSON.stringify({ sources: { a: { repo: "o/a", ref: "main" } } }));
    expect(diffManifestLock(empty, lock)).toEqual([
      "skills/z (a) is in the lock but not in skills.json",
    ]);
  });
});

describe("integrity", () => {
  test("is order independent and sensitive to path, size and bytes", () => {
    const a = { path: "a", bytes: Buffer.from("1") };
    const b = { path: "b", bytes: Buffer.from("2") };
    expect(integrityOf([a, b])).toBe(integrityOf([b, a]));
    expect(integrityOf([a])).not.toBe(integrityOf([{ ...a, path: "c" }]));
    expect(integrityOf([a])).not.toBe(integrityOf([{ ...a, bytes: Buffer.from("3") }]));
    expect(integrityOf([a, b])).toMatch(/^sha256-[A-Za-z0-9+/]+=*$/);
    expect(hashBytes(Buffer.from("x"))).toBe(hashBytes(Buffer.from("x")));
  });
});

describe("git helpers", () => {
  test("ref resolves to commit for branches, tags and annotated tags", () => {
    let repo = makeRepo({ "skills/a/SKILL.md": skillMd("a") });
    tag(repo, "v1");
    const first = repo.sha;
    repo = commit(repo, { "skills/a/extra.md": "x" });
    tag(repo, "v2", true);
    expect(resolveRef(defaultGit, repo.url, "main")).toBe(repo.sha);
    expect(resolveRef(defaultGit, repo.url, "v1")).toBe(first);
    expect(resolveRef(defaultGit, repo.url, "v2")).toBe(repo.sha);
    expect(resolveRef(defaultGit, repo.url, "HEAD")).toBe(repo.sha);
    expect(resolveRef(defaultGit, repo.url, first)).toBe(first);
    expect(() => resolveRef(defaultGit, repo.url, "nope")).toThrow(/was not found/);
  });

  test("lists files and reads exact bytes", () => {
    const bytes = Buffer.from([0, 1, 2, 255, 13, 10, 13, 10]);
    const repo = makeRepo(
      {
        "skills/a/SKILL.md": skillMd("a"),
        "skills/a/bin.dat": bytes,
        "skills/a/run.sh": "#!/bin/sh\n",
      },
      ["skills/a/run.sh"],
    );
    const cache = join(tmp(), "c");
    const bare = ensureCommit(defaultGit, cache, repo.url, repo.sha);
    expect(ensureCommit(defaultGit, cache, repo.url, repo.sha)).toBe(bare);
    const files = listFiles(defaultGit, bare, repo.sha, "skills/a");
    expect(files.map((f) => f.path)).toEqual([
      "skills/a/SKILL.md",
      "skills/a/bin.dat",
      "skills/a/run.sh",
    ]);
    expect(files.find((f) => f.path.endsWith("run.sh"))?.executable).toBe(true);
    const blobs = readBlobs(
      defaultGit,
      bare,
      files.map((f) => f.oid),
    );
    expect(blobs.get(files[1]?.oid ?? "")).toEqual(bytes);
    expect(readBlobs(defaultGit, bare, []).size).toBe(0);
    expect(listFiles(defaultGit, bare, repo.sha, "skills/none")).toEqual([]);
  });
});
