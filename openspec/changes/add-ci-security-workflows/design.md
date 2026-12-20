# Design

## Context

- One workflow, `ci.yml`, runs `npm run ci` (build, typecheck, lint, test, license headers, dependency licenses) on Node 22. It triggers on `main`; the default branch is `master`, so it never runs on pushes to the default branch.
- The repository is public, has a tracked `package-lock.json`, one runtime dependency (`zod`), and is owned by a single maintainer.
- `engines` says `>=20`, but vitest 5 needs `^22.12 || ^24 || >=26`, so the claim has never been true for development. Only Node 22 has been run locally.
- The tests spawn `git` and `sh` and kill process groups, so POSIX behavior matters; macOS differs from Linux in temp-directory symlinks.
- Nothing has been pushed from this working copy yet, and three commits are local only.

## Goals / Non-Goals

**Goals:**
- Every rule in `repository-quality-gates` is enforced by a file in the repository, except repository settings, which are recorded as files and applied separately.
- The workflows model the discipline the factory asks of the projects it works on.

**Non-Goals:**
- Releases, npm provenance, coverage reporting, Windows support, CODEOWNERS, auto-merge.
- Any change to runtime code.

## Decisions

**1. Branch name stays `master`.** Triggers are fixed to it. Renaming touches clones and settings for no functional gain, since the factory reads the base branch from the remote.

**2. One aggregate `gate` job is the only required check.** It depends on every blocking job and fails unless each result is `success` (a skipped or cancelled dependency counts as failure). The only exception is dependency review, which runs on pull requests only, so its skip is accepted on other events. Alternative: require each matrix job by name. Rejected because matrix job names change with the matrix and the ruleset would silently stop matching, leaving a check "expected" forever.

**3. Test matrix: Node 22, 24 and 26 on Ubuntu running the full `npm run ci`; Node 22 on macOS.** `engines` becomes `>=22.12`. Node 20 is end-of-life and cannot run the tooling. macOS is included because of process-group and temp-path behavior. Windows is documented unsupported because verification commands run through `sh -c` and timeouts kill POSIX process groups. Alternative considered: keep Node 20 and smoke-test `dist/` on it; rejected as a promise nothing else supports.

**4. All blocking jobs live in one workflow, `ci.yml`, with no path filters.** The test matrix, package smoke test, CodeQL, dependency review and workflow lint are jobs in it, so `gate` can list all of them in `needs`. Path filters would leave a required check pending on documentation-only changes. The workflow also has a weekly schedule trigger, which rescans CodeQL against newer queries and checks that `master` still builds against fresh dependencies. Alternative: one workflow per tool; rejected because a single aggregate can only depend on jobs in its own workflow, so each would need its own required check.

**5. CodeQL as a workflow file, not the settings-UI default setup.** It is versioned, pinned and reviewable. It scans JavaScript/TypeScript and the workflow files.

**6. Dependency review checks vulnerabilities only.** Licenses stay with the existing `deps:check` script so there is one policy list to maintain.

**7. Workflow linting with zizmor.** It reports unpinned actions, excessive permissions and injection-prone expressions, which are the rules the spec states.

**8. Least privilege.** Top-level `permissions: contents: read`; scanning jobs add only `security-events: write` (CodeQL upload) or `pull-requests: read` as needed. No secrets and no `pull_request_target`. Actions are pinned to full SHAs with a `# vX.Y.Z` comment, maintained by Dependabot. `concurrency` cancels superseded runs on a pull request; pushes to `master` are not cancelled. Every job sets `timeout-minutes`.

**9. Package smoke test.** After the build, `npm pack`, install the archive into an empty temp directory and run the installed binary with `--help`. This catches missing `files` entries that the source-level tests cannot.

**10. Scheduled jobs inform through status badges.** A separate weekly workflow, `scheduled.yml`, runs `npm audit` and OpenSSF Scorecard (publishing results). They fail red and nothing else is created, so no issue noise and no extra permissions. README badges: CI (which includes CodeQL), scheduled audit, Scorecard, last commit, license, Node range. Alternative: auto-open an issue on failure; rejected as noise and extra write permission for a one-person repository.

**11. Dependabot.** Ecosystems `npm` and `github-actions`, weekly. Groups: development-dependency minor and patch updates; all actions together; `zod` on its own; majors one per proposal. A 3 to 7 day cooldown on non-security updates, an open-PR limit of about 5, no auto-merge. Security updates are immediate and ungrouped. Dependabot pull requests run with a read-only token and no secrets, which matches decision 8.

**12. Ruleset as JSON, applied on approval.** `.github/rulesets/master.json` holds pull request required with zero approvals, the `gate` check, no force-push or deletion, and bypass for the repository admin role with mode `pull_request`. Alternative: classic branch protection; rejected because its administrator bypass is all-or-nothing, so direct pushes would skip checks. Applying it with `gh api`, and enabling secret scanning, push protection and Dependabot alerts, are the final tasks and wait for explicit approval.

**13. No real harnesses in CI.** The stubbed end-to-end tests are the CI coverage; `scripts/first-run.ts` stays a manual procedure. This is what keeps decision 8's no-secrets rule true.

## Risks / Trade-offs

- [Node 24 or 26 fails on first run] → Treat the first run as the test; fix the cause, or narrow the matrix and the declared range if a version is genuinely unsupported.
- [Applying the ruleset before the workflows exist blocks the pull request that adds them] → Rollout order: push, pull request, merge, confirm green, then apply. The spec requires this.
- [zizmor or CodeQL produce findings on the new workflows] → Fix them in this change; they are the point.
- [Scheduled failures go unnoticed because badges do not notify] → Accepted for a solo repository; add a notification channel later if it proves a problem.
- [Pinned SHAs are unreadable] → The version comment and Dependabot's maintenance of both.
- [The matrix and cooldown values are judgment calls] → Revisit after a few weeks of real pull requests.

## Migration Plan

1. Land the files on a branch and open a pull request (needs the maintainer's go-ahead to push).
2. Fix whatever the first CI, CodeQL, zizmor and matrix runs report. Dependency review needs the repository's dependency graph, which is off until Dependabot alerts are enabled, so enable alerts (with approval) at this step; the first run failed on exactly this.
3. Merge once green; confirm the badges and the `gate` check on `master`.
4. With explicit approval, apply the ruleset and enable the remaining repository settings (secret scanning and push protection were already on by default for this public repository); check that a direct push is rejected and a pull request merges.
5. Rollback: delete the ruleset or disable a setting in the repository settings; the workflow files can be reverted like any commit.
