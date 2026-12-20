# Repository settings

Some protection lives in GitHub settings, not in files. This page records what is intended and how to apply it. **Nothing here is applied automatically**: each step changes the repository's settings and is run by the maintainer on purpose.

## Order matters

1. Enable Dependabot alerts first. Dependency review needs the dependency graph, which GitHub turns on with them; without it the `dependency-review` job fails with `Forbidden` and so does `gate`.
2. Merge the change that adds the workflows (`.github/workflows/ci.yml`).
3. Check that the `gate` job has passed at least once on `master`. A required check that has never run leaves every pull request waiting.
4. Apply the ruleset, then the remaining settings below.
5. Check the result: a direct push to `master` is rejected, and a pull request merges.

## Branch ruleset

`.github/rulesets/master.json` is the intended ruleset for `master`:

| Rule | Setting |
|---|---|
| Pull request required | yes, with 0 approving reviews (the only maintainer cannot approve their own pull request) |
| Required status check | `gate` (the aggregate job in `ci.yml`; the test matrix can change without touching the ruleset) |
| Force pushes | blocked |
| Deletion | blocked |
| Merge method | squash only (releases are versioned from the squashed commit title) |
| Bypass | the repository admin role (id 5), **through pull requests only**: a pull request can be merged with a failing or missing check and the merge is recorded as a bypass, but pushing straight to `master` is still rejected |

The file is not validated by GitHub until it is applied, so check the response when you apply it.

```sh
gh api -X POST repos/{owner}/{repo}/rulesets --input .github/rulesets/master.json
```

To change it later, edit the file and update the ruleset with `gh api -X PUT repos/{owner}/{repo}/rulesets/<id> --input .github/rulesets/master.json` (list ids with `gh api repos/{owner}/{repo}/rulesets`).

## Settings to enable

| Setting | Why | Command |
|---|---|---|
| Secret scanning and push protection | stops a pushed credential from landing (already on by default for a public repository) | `gh api -X PATCH repos/{owner}/{repo} --input -` with `{"security_and_analysis":{"secret_scanning":{"status":"enabled"},"secret_scanning_push_protection":{"status":"enabled"}}}` |
| Dependabot alerts | advisories for dependencies, and the dependency graph that dependency review needs (enable this first) | `gh api -X PUT repos/{owner}/{repo}/vulnerability-alerts` |
| Dependabot security updates | immediate security update pull requests | `gh api -X PUT repos/{owner}/{repo}/automated-security-fixes` |
| Private vulnerability reporting | the route `SECURITY.md` points to | `gh api -X PUT repos/{owner}/{repo}/private-vulnerability-reporting` |
| Delete merged pull request branches | no cleanup needed after a merge | `gh api -X PATCH repos/{owner}/{repo} -F delete_branch_on_merge=true` |

## Release setup

The release workflows (`release-prepare.yml`, `release-publish.yml`) need the settings below. The steps outside GitHub (npm organization, placeholder package, token, trusted publisher) are listed in [RELEASING.md](../RELEASING.md). Apply these only on purpose, in this order, and check each result.

1. **Merge settings.** Squash merges only, with the pull request title as the commit title and the pull request description as the message, so a breaking-change or release-as line typed in the description reaches the commit:
   ```sh
   gh api -X PATCH repos/{owner}/{repo} -F allow_squash_merge=true -F allow_merge_commit=false -F allow_rebase_merge=false \
     -f squash_merge_commit_title=PR_TITLE -f squash_merge_commit_message=PR_BODY
   ```
2. **Environments** (Settings, Environments, or `gh api -X PUT repos/{owner}/{repo}/environments/<name>`):

   | Environment | Used by | Deployment branches | Reviewer | Holds |
   |---|---|---|---|---|
   | `release-prepare` | the Prepare release job | `master` only | none | the secret `RELEASE_PLEASE_TOKEN` |
   | `release` | the publish job; also the environment name npm trusts | `master` only | the maintainer (self-review allowed, as there is one maintainer) | nothing |

   Pull request workflows, forks and Dependabot cannot read either environment's secrets.
3. **Release token.** A fine-grained personal access token for this repository only, with Contents and Pull requests read and write and nothing else (in particular not Workflows), expiring within 90 days, stored as `RELEASE_PLEASE_TOKEN` in `release-prepare`. Rotate it before it expires.
4. **Ruleset update.** After the pull request that adds the workflows and the title check has merged and `gate` has passed on `master`, update the existing ruleset from `.github/rulesets/master.json` (see above) so it allows squash only.

Apply the merge settings and the ruleset update together, and only after the title check has merged and run: until then squash-only merges would use titles nothing has checked.

## Not configured on purpose

- Auto-merge for Dependabot: even green update pull requests wait for the maintainer.
- Required reviews and code owners: there is one maintainer.
- Secrets for CI: pull request workflows use no repository secrets. The only secret is the release token, readable only by the manual Prepare release job on `master`; npm publishing stores no credential.
