# Proposal

## Why

The repository is public and has one CI workflow that never runs on the default branch (it triggers on `main`; the branch is `master`), tests one Node version although `engines` claims `>=20` (the test and lint tooling needs 22.12 or newer), and has no static analysis, dependency updates, security policy or branch protection. A tool that runs agents against other people's repositories should hold its own repository to the same discipline, and the rules should be written down so they do not quietly regress.

## What Changes

- Rework CI: trigger on `master` and pull requests, test Node 22, 24 and 26 on Linux and Node 22 on macOS, smoke-test the packed package, and expose one aggregate `gate` job as the only required check.
- Add static and supply-chain scanning on pull requests: CodeQL (JavaScript/TypeScript and workflows), dependency review for vulnerabilities, and workflow linting.
- Add scheduled jobs that inform without blocking: weekly `npm audit` and OpenSSF Scorecard.
- Pin every action by commit SHA, give workflows read-only tokens by default, and keep secrets and `pull_request_target` out of pull-request workflows.
- Add Dependabot for `npm` and `github-actions` (weekly, grouped, with a cooldown, security updates immediate).
- Keep a ruleset for `master` in the repo as JSON (pull request required with no approvals, `gate` required, no force-push or deletion, admin bypass through pull requests only), and apply it, together with secret scanning, push protection and Dependabot alerts, only on the maintainer's explicit go-ahead.
- Add `SECURITY.md`, README badges and support notes, raise `engines` to `>=22.12`, and remove the stale `.factory-runs/` ignore entry.
- **BREAKING**: Node 20 is no longer supported, and Windows is documented as unsupported (use WSL).

## Capabilities

### New Capabilities
- `repository-quality-gates`: which checks must pass before a change lands on `master`, how those checks are kept safe and reproducible, which checks inform without blocking, and how repository protection is recorded and applied.

### Modified Capabilities

None. Existing capabilities describe the factory's runtime behavior, which does not change.

## Impact

- New and changed files under `.github/` (workflows, `dependabot.yml`, ruleset JSON), plus `SECURITY.md`, `README.md`, `package.json`, `.gitignore` and a short docs note on repository settings.
- GitHub settings change only at the final tasks, on explicit approval; until then the repository's settings are untouched.
- Users on Node 20 lose support. No runtime code changes.
- Out of scope: releases and npm provenance, coverage reporting, Windows support, CODEOWNERS and auto-merge.
