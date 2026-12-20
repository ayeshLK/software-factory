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

## Not configured on purpose

- Auto-merge for Dependabot: even green update pull requests wait for the maintainer.
- Required reviews and code owners: there is one maintainer.
- Workflows never use repository secrets, so none are set for CI.
