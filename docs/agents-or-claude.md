# Should skills live in .agents/skills or .claude/skills?

Put the real copy in `.agents/skills`. Codex, Cursor, Gemini CLI and OpenCode read that folder directly. Claude Code reads `.claude/skills`, so add it as a mirror:

```json
{ "targets": [".agents/skills"], "mirrors": [".claude/skills"] }
```

The mirror is a relative symlink to the real copy (a junction on Windows, a plain copy if links are not allowed). `verify` checks the mirror too.
