# How do I check installed skills were not modified?

```bash
npx skill-lockfile verify
```

It recomputes the integrity of every installed skill and compares it with `skills-lock.json`. On a difference it prints the files that changed, were added or were removed, and exits with code 1. It also checks mirrors and pinned single files.

Run it in CI with the GitHub Action, or as a pre-commit step. An agent that edits a skill in place, or a script dropped into a skill folder, shows up here.
