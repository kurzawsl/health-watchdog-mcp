# health-watchdog-mcp — Decisions Log

This file captures *why*, not *what*. Read before opening a PR.
Append new entries at the TOP. Keep entries ≤15 lines.

## 2026-04-23 — docs: README polish — badges, install snippet, example output
**Context**: README lacked install instructions, examples, or badges; repo looked abandoned from the outside. (commit 5ffacac)
**Decision**: Polished README with badges, install snippet, example output.
**Why this over alternatives**: Public repos are judged by their cover; professional docs are a cheap signal.
**Consequences**: Future README edits should match the tone + structure. Don't degrade it.
---

## 2026-04-23 — security: use execFile for user-input command args (CVE-potential shell 
**Context**: Unspecified external risk or critic finding (see PR and git log for details). (commit bde148a)
**Decision**: Applied the security fix described in the PR title.
**Why this over alternatives**: Defense in depth — the alternative (doing nothing / accepting risk) was not viable once the finding surfaced.
**Consequences**: Any caller passing previously-accepted unsafe input will now get an error. Callers must update to valid inputs.
---

## 2026-04-23 — chore: prep for public release
**Context**: Repo was private; going public required LICENSE, clean package.json, no committed secrets. (commit 6282662)
**Decision**: Added MIT LICENSE, polished package.json (description, author, repository, keywords), tightened .gitignore.
**Why this over alternatives**: Public-repo hygiene is a gate — any secret in history is permanent exposure.
**Consequences**: Future commits must not add secrets. .env is gitignored; credentials must come from env vars.
---

## 2026-04-23 — ci: add CI workflow, extract parsers to lib/, add 18 unit tests
**Context**: Repo had no CI before this commit. Every push was merged without automated verification. (commit 8f2bebd)
**Decision**: Added GitHub Actions workflow + unit tests extracted into lib/. Enforced via npm test.
**Why this over alternatives**: Manual review alone didn't catch regressions; Tier-1 repos get full CI, Tier-2 smoke-only.
**Consequences**: All future PRs run on Node 20+22 matrix. Breaking changes to shared test harness block merges.
---

