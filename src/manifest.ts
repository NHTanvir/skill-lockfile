export interface SourceDef {
  repo: string;
  ref: string;
}

export interface SkillDef {
  source: string;
  path: string;
}

export interface FileDef {
  source: string;
  path: string;
  to: string;
}

export interface Manifest {
  targets: string[];
  mirrors: string[];
  sources: Record<string, SourceDef>;
  skills: SkillDef[];
  files: FileDef[];
}

export class ManifestError extends Error {}

const SOURCE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const REPO =
  /^(?:[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+|https?:\/\/\S+|ssh:\/\/\S+|git@\S+|file:\/\/\S+)$/;
const REF = /^[A-Za-z0-9][A-Za-z0-9._/@-]*$/;

/** A relative path with no `..` segments, so it cannot leave its folder. */
export function safeRelative(path: unknown): path is string {
  if (typeof path !== "string" || path === "" || path.includes("\0") || path.includes("\\"))
    return false;
  if (path.startsWith("/") || /^[A-Za-z]:/.test(path)) return false;
  return !path.split("/").some((part) => part === ".." || part === "");
}

export function parseManifest(text: string): Manifest {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (error) {
    throw new ManifestError(`skills.json is not valid JSON: ${(error as Error).message}`);
  }
  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    throw new ManifestError("skills.json must be a JSON object");
  }
  const raw = data as Record<string, unknown>;
  const fail = (message: string): never => {
    throw new ManifestError(`skills.json: ${message}`);
  };
  const list = (key: "targets" | "mirrors", fallback: string[]): string[] => {
    const value = raw[key] ?? fallback;
    if (!Array.isArray(value) || value.some((item) => !safeRelative(item))) {
      return fail(`${key} must be a list of relative folder paths`);
    }
    return value as string[];
  };
  const targets = list("targets", [".agents/skills"]);
  if (targets.length === 0) fail("targets must name at least one folder");
  const mirrors = list("mirrors", []);
  const sourcesRaw = raw.sources ?? {};
  if (typeof sourcesRaw !== "object" || sourcesRaw === null || Array.isArray(sourcesRaw)) {
    fail("sources must be an object");
  }
  const sources: Record<string, SourceDef> = {};
  for (const [name, def] of Object.entries(sourcesRaw as Record<string, unknown>)) {
    const entry = (def ?? {}) as Record<string, unknown>;
    if (!SOURCE_NAME.test(name))
      fail(`sources.${name}: the name may use letters, digits, '.', '_' and '-'`);
    if (typeof entry.repo !== "string" || !REPO.test(entry.repo) || entry.repo.startsWith("-")) {
      fail(`sources.${name}.repo must be owner/repo or a git URL`);
    }
    const ref = entry.ref ?? "HEAD";
    if (typeof ref !== "string" || (ref !== "HEAD" && !REF.test(ref))) {
      fail(`sources.${name}.ref must be a branch, tag or commit`);
    }
    sources[name] = { repo: entry.repo as string, ref: ref as string };
  }
  const entries = (key: "skills" | "files"): Record<string, unknown>[] => {
    const value = raw[key] ?? [];
    if (!Array.isArray(value)) return fail(`${key} must be a list`);
    return value as Record<string, unknown>[];
  };
  const skills = entries("skills").map((item, i): SkillDef => {
    if (typeof item?.source !== "string" || !(item.source in sources)) {
      fail(`skills[${i}].source must name an entry in sources`);
    }
    if (!safeRelative(item.path))
      fail(`skills[${i}].path must be a relative path inside the repository`);
    return { source: item.source as string, path: item.path as string };
  });
  const files = entries("files").map((item, i): FileDef => {
    if (typeof item?.source !== "string" || !(item.source in sources)) {
      fail(`files[${i}].source must name an entry in sources`);
    }
    if (!safeRelative(item.path))
      fail(`files[${i}].path must be a relative path inside the repository`);
    if (!safeRelative(item.to)) fail(`files[${i}].to must be a relative path inside the project`);
    return { source: item.source as string, path: item.path as string, to: item.to as string };
  });
  return { targets, mirrors, sources, skills, files };
}

export function serializeManifest(manifest: Manifest): string {
  const body: Record<string, unknown> = { targets: manifest.targets };
  if (manifest.mirrors.length) body.mirrors = manifest.mirrors;
  body.sources = manifest.sources;
  body.skills = manifest.skills;
  if (manifest.files.length) body.files = manifest.files;
  return `${JSON.stringify(body, null, 2)}\n`;
}

export const folderName = (path: string): string => path.split("/").pop() ?? path;
