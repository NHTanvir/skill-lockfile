# "skills-lock.json is out of date": what does --frozen do?

`install --frozen` is for CI. It installs exactly what the lock says and refuses to change anything:

- If the lock is missing, it fails.
- If `skills.json` and the lock disagree (a skill added, removed or its source changed), it fails and lists the differences.
- It never writes `skills-lock.json`.

Fix an out-of-date lock locally with `npx skill-lockfile install`, review the change and commit it.
