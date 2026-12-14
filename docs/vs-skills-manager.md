# skill-lockfile vs Skills Manager

[xingkongliang/skills-manager](https://github.com/xingkongliang/skills-manager) is a desktop application with a skill library, presets, many agent targets and backup. This is a small command line tool for reproducible project installs.

| | skill-lockfile | Skills Manager |
|---|---|---|
| Form | CLI, no runtime dependencies | Desktop app |
| State | `skills.json` and `skills-lock.json` in your repository | A library in your home folder |
| Reproducible in CI | Yes, `install --frozen` | A preset is a one-time copy |
| Tamper detection | `verify` against per-file hashes | Update tracking |
| Marketplace, GUI, backup | No | Yes |

Use skill-lockfile when a repository, team or CI needs the same skills everywhere and proof they were not modified. Use Skills Manager for a personal desktop tool to browse, sync and back up skills across many tools.
