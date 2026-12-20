# Tasks

## 1. Package and documentation baseline

- [x] 1.1 Raise `engines.node` to `>=22.12` and remove the stale `.factory-runs/` entry from `.gitignore`
- [x] 1.2 Update the README prerequisites (Node 22.12 or newer; Linux and macOS supported, Windows unsupported with WSL as the alternative) and point the specs reference to `openspec/specs/`
- [x] 1.3 Add `SECURITY.md` with the private reporting route (GitHub private vulnerability reporting) and the supported-versions statement

## 2. CI workflow

- [x] 2.1 Rewrite `ci.yml`: triggers on `master` pushes, pull requests and a weekly schedule; read-only default permissions; concurrency cancelling superseded pull request runs; `timeout-minutes` on every job; no path filters
- [x] 2.2 Add the test job with a matrix of Node 22, 24 and 26 on Ubuntu and Node 22 on macOS, each running `npm ci` and `npm run ci`
- [x] 2.3 Add the package smoke-test job: build, `npm pack`, install the archive in an empty temp directory, run the installed binary with `--help`
- [x] 2.4 Add the CodeQL job (JavaScript/TypeScript and workflow files) with only the extra permission it needs
- [x] 2.5 Add the dependency-review job (vulnerabilities only) and the workflow-lint job (zizmor)
- [x] 2.6 Add the `gate` job that depends on every blocking job and fails on any result other than success, including skipped and cancelled
- [x] 2.7 Pin every action to a full commit SHA with a version comment, and confirm no workflow uses secrets or `pull_request_target`
- [x] 2.8 Add `scheduled.yml`: weekly `npm audit` and OpenSSF Scorecard with published results, not required for merging

## 3. Dependency updates and repository protection files

- [x] 3.1 Add `.github/dependabot.yml` for `npm` and `github-actions` per the design (weekly, grouped, `zod` separate, majors one each, cooldown, open-PR limit, no auto-merge)
- [x] 3.2 Add `.github/rulesets/master.json` per the design and a short `docs/repository-settings.md` listing the ruleset, the settings to enable (secret scanning, push protection, Dependabot alerts, private vulnerability reporting) and the order to apply them
- [x] 3.3 Add README badges: CI, scheduled audit, Scorecard, last commit, license, supported Node range

## 4. Verification

- [x] 4.1 Run the new workflow files through a local YAML and workflow linter, and run `npm run ci` and `openspec validate --strict` locally
- [x] 4.2 With the maintainer's approval, push a branch and open a pull request; fix whatever the first runs of the matrix, CodeQL, dependency review and workflow lint report, until `gate` is green (this includes enabling Dependabot alerts, with approval, so the dependency graph exists)
- [ ] 4.3 Confirm the badges render and a scheduled run of `scheduled.yml` succeeds (a manual dispatch is enough)

## 5. Apply repository protection (each step needs the maintainer's explicit approval)

- [ ] 5.1 Merge the pull request, confirm `gate` has passed on `master`, then apply the ruleset with `gh api`
- [ ] 5.2 Enable the remaining settings: Dependabot security updates and private vulnerability reporting (secret scanning and push protection were already on; Dependabot alerts were enabled in 4.2)
- [ ] 5.3 Check that a direct push to `master` is rejected and that a pull request merges, including a bypassed merge with a red check

## Workflow follow-up

- Archive the change after task 5.3, then revisit the matrix and cooldown values after a few weeks of real pull requests.
