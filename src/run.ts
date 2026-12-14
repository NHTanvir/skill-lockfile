import { homedir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import {
  add,
  type Context,
  init,
  install,
  LockError,
  list,
  ManifestError,
  outdated,
  remove,
  UserError,
  update,
  verify,
} from "./commands.js";
import { defaultGit } from "./git.js";
import { ResolveError } from "./resolve.js";

export interface Io {
  out: (text: string) => void;
  err: (text: string) => void;
  ctx: Context;
}

export const defaultIo = (): Io => ({
  out: (text) => process.stdout.write(`${text}\n`),
  err: (text) => process.stderr.write(`${text}\n`),
  ctx: {
    cwd: process.cwd(),
    cacheDir: process.env.SKILL_LOCKFILE_CACHE ?? join(homedir(), ".cache", "skill-lockfile"),
    git: defaultGit,
    platform: process.platform,
  },
});

const USAGE = `skill-lockfile <command> [options]

Commands:
  init                         create skills.json
  add <repo|source> <path>     add a skill, pin it and install it   [--ref <ref>]
  remove <name|path>           remove a skill and delete its folders
  install [--frozen]           install exactly what the lock says (--frozen never changes it)
  update [name]                move one skill (or all) to the newest commit of its ref
  outdated                     show skills with a newer commit upstream
  verify                       check installed files against the lock (exit 1 on any difference)
  list                         show the skills in skills.json

Options:
  --json                       machine-readable output for list, outdated and verify`;

const short = (sha: string): string => sha.slice(0, 7);

export function run(argv: string[], io: Io = defaultIo()): number {
  let parsed: ReturnType<typeof parseArgs>;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        frozen: { type: "boolean", default: false },
        json: { type: "boolean", default: false },
        ref: { type: "string" },
        help: { type: "boolean", short: "h", default: false },
      },
    });
  } catch (error) {
    io.err((error as Error).message);
    return 2;
  }
  const [command, ...rest] = parsed.positionals;
  const { values } = parsed;
  if (!command || values.help) {
    io.out(USAGE);
    return command || values.help ? 0 : 2;
  }
  const ctx = io.ctx;
  const json = values.json === true;
  try {
    switch (command) {
      case "init":
        init(ctx);
        io.out("created skills.json");
        return 0;
      case "add": {
        if (rest.length !== 2) {
          io.err("usage: add <repo|source> <path-in-repo> [--ref <ref>]");
          return 2;
        }
        const result = add(ctx, rest[0] ?? "", rest[1] ?? "", values.ref as string | undefined);
        io.out(`installed ${result.installed.join(", ")}`);
        return 0;
      }
      case "remove": {
        if (!rest[0]) {
          io.err("usage: remove <name|path>");
          return 2;
        }
        const result = remove(ctx, rest[0]);
        for (const path of result.removed) io.out(`removed ${path}`);
        return 0;
      }
      case "install": {
        const result = install(ctx, { frozen: values.frozen === true });
        io.out(
          `installed ${result.installed.length} skill(s)${result.lockWritten ? ", wrote skills-lock.json" : ""}`,
        );
        for (const path of result.removed) io.out(`removed ${path}`);
        return 0;
      }
      case "update": {
        const result = update(ctx, rest[0]);
        io.out(
          `updated; ${result.installed.length} skill(s) installed${result.lockWritten ? ", wrote skills-lock.json" : ", nothing changed"}`,
        );
        return 0;
      }
      case "outdated": {
        const items = outdated(ctx);
        if (json) io.out(JSON.stringify(items, null, 2));
        else if (items.length === 0) io.out("all skills are up to date");
        else
          for (const o of items)
            io.out(`${o.name} (${o.source}): ${short(o.current)} -> ${short(o.latest)}`);
        return 0;
      }
      case "verify": {
        const report = verify(ctx);
        if (json) io.out(JSON.stringify(report, null, 2));
        else if (report.ok)
          io.out(`all ${report.checked} installed item(s) match skills-lock.json`);
        else {
          for (const p of report.problems) {
            io.out(`${p.kind}: ${p.name} (${p.where})${p.note ? ` - ${p.note}` : ""}`);
            for (const f of p.changed) io.out(`  changed ${f}`);
            for (const f of p.added) io.out(`  added   ${f}`);
            for (const f of p.removed) io.out(`  removed ${f}`);
          }
        }
        return report.ok ? 0 : 1;
      }
      case "list": {
        const items = list(ctx);
        if (json) io.out(JSON.stringify(items, null, 2));
        else
          for (const i of items)
            io.out(`${i.name.padEnd(28)} ${i.source.padEnd(20)} ${short(i.commit)}`);
        return 0;
      }
      default:
        io.err(`unknown command '${command}'\n${USAGE}`);
        return 2;
    }
  } catch (error) {
    if (
      error instanceof UserError ||
      error instanceof ManifestError ||
      error instanceof LockError ||
      error instanceof ResolveError
    ) {
      io.err(`error: ${error.message}`);
      return 1;
    }
    io.err(`error: ${(error as Error).message}`);
    return 1;
  }
}
