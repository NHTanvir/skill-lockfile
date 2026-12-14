# How do I share the same agent skills across my team?

Commit two files and the skills folder:

```bash
npx skill-lockfile add anthropics/skills skills/webapp-testing
git add skills.json skills-lock.json .agents/skills
```

A teammate (or CI) runs `npx skill-lockfile install --frozen` and gets the same bytes. Because the lock holds the exact commit and a hash of every file, nobody gets a newer or different version by accident. To change a skill, run `skill-lockfile update <name>`, review the diff and commit it like any dependency bump.
