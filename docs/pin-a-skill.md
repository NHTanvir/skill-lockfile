# How do I pin a skill to a commit?

`add` pins it for you: it resolves the ref to a commit and writes that commit into `skills-lock.json`.

```bash
npx skill-lockfile add anthropics/skills skills/pdf --ref v1.2.0
```

`ref` can be a branch, a tag or a full 40-character commit hash. To pin to an exact commit, put the hash in `skills.json`:

```json
{ "sources": { "anthropic": { "repo": "anthropics/skills", "ref": "c82f95bc9d46711013adb11f692bcd915f559ce0" } } }
```

Until you run `update`, installs keep using the locked commit even if the branch moves.
