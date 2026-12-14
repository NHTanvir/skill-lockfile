# skill-lockfile — a lockfile for agent skills: pin, install and verify SKILL.md folders

package-lock for agent skills: declare, pin, install and verify the exact skills your project uses.

```bash
npx skill-lockfile init
npx skill-lockfile add anthropics/skills skills/webapp-testing
git add skills.json skills-lock.json .agents/skills
```

On any other laptop or CI runner:

```bash
npx skill-lockfile install --frozen   # the same bytes, or it fails
npx skill-lockfile verify             # exit 1 if any installed file changed
```

- **Committed and reproducible.** `skills.json` says what you want. `skills-lock.json` records the exact commit and a sha256 integrity for every skill and every file in it. `install --frozen` rebuilds identical bytes and never edits the lock.
- **Headless and small.** Zero runtime dependencies. It needs only `git` on the PATH, no desktop app.
- **Tamper and drift detection.** `verify` recomputes each installed folder's integrity and lists the changed, added and removed files. Skills can ship scripts that agents run, so a silent edit matters.
- **`.agents/skills` by default.** The cross-agent folder, with optional mirrors (a relative symlink, a junction on Windows, a copy if linking fails) into `.claude/skills` and others.
- **Pin more than skills.** A `files` entry pins any single file from a repository at a commit, such as a shared `AGENTS.md`.
- **Grouped by source.** Both files are keyed by source repository, so which skills come from where is the file layout.

## skills.json

```json
{
  "targets": [".agents/skills"],
  "mirrors": [".claude/skills"],
  "sources": { "anthropic": { "repo": "https://github.com/anthropics/skills", "ref": "main" } },
  "skills": [{ "source": "anthropic", "path": "skills/webapp-testing" }],
  "files": [{ "source": "anthropic", "path": "README.md", "to": "docs/anthropic-skills.md" }]
}
```

`ref` is a branch, tag or full commit hash; semver ranges are not resolved. `repo` is `owner/repo` or any git URL. A skill is installed to a folder named after the last part of its path, so two skills cannot share one.

## Commands

| Command | What it does |
|---|---|
| `init` | create `skills.json` |
| `add <repo or source> <path> [--ref r]` | add a skill, pin it, install it |
| `remove <name or path>` | remove it from the manifest and delete its folders |
| `install [--frozen]` | install exactly what the lock says; resolve and lock anything new |
| `update [name]` | move one skill (or all) to the newest commit of its ref |
| `outdated` | show skills whose ref has a newer commit |
| `verify` | compare installed files with the lock; exit 1 on any difference |
| `list` | show the skills in `skills.json` |

`--json` gives machine-readable output for `list`, `outdated` and `verify`.

## How it stays exact

Each skill is fetched at its locked commit into a bare repository in the cache (`~/.cache/skill-lockfile`, or `SKILL_LOCKFILE_CACHE`). File bytes come from `git cat-file --batch`, which ignores `core.autocrlf` and filters, so Windows gets the same bytes as Linux. Git is started with argument lists, never a shell. Installs are written to a staging folder and swapped in, so a failure leaves no half-installed skill and no new lock.

The integrity is a sha256 over the sorted path, size and bytes of every file. File modes are not part of it, because Windows cannot keep them; executable files are still written executable on systems that support it. Symlinks and submodules inside a skill are refused.

## GitHub Action

```yaml
- uses: NHTanvir/skill-lockfile@v0.1
```

It runs `npx skill-lockfile verify` and fails the job if installed skills no longer match the lock.

## For coding agents

```
Skills in .agents/skills/ are managed by skill-lockfile; never edit them in place.
To add one: npx skill-lockfile add <owner/repo> <path-in-repo>   (updates skills.json + skills-lock.json)
Before finishing, run: npx skill-lockfile verify   (must exit 0)
```

## Docs

- [How do I share the same agent skills across my team?](docs/share-skills-with-a-team.md)
- [How do I pin a skill to a commit?](docs/pin-a-skill.md)
- [How do I check installed skills were not modified?](docs/check-for-modifications.md)
- ["skills-lock.json is out of date": what does --frozen do?](docs/frozen.md)
- [Should skills live in .agents/skills or .claude/skills?](docs/agents-or-claude.md)
- [skill-lockfile vs Skills Manager](docs/vs-skills-manager.md)

## What this is not

No GUI, tray app or desktop installer. No marketplace, search or registry server. No MCP server or plugin management. No skill content validation rules. No cloud backup, accounts or multi-device sync. No semver range resolution.

## Development

```bash
npm ci
npm run check    # biome, tsc, vitest
npm run build    # tsup -> lib/
```

Requires Node 22 or newer and `git` 2.30 or newer. MIT licensed.
