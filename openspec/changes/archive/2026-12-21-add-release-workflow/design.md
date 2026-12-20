# Design

## Context

- The package is `private`, version `0.0.0`, with no tag, changelog or `repository` field. `files` already limits the archive to `dist`, `assets`, `LICENSE` and `README.md`, and CI smoke-tests the packed archive.
- `master` is protected by a ruleset (pull request required, `gate` required, admin bypass through pull requests only). Merge commits, squash and rebase are all currently allowed, and the commit history is not conventional (none of 29 commits).
- The maintainer already runs a release-please setup in another repository (two manual workflows, protected release environment, signed Go binaries). This design reuses its shape and drops what only a native-binary product needs.
- npm trusted publishing (OIDC) can only be configured for a package that already exists, needs npm 11.15 or newer and Node 22.14 or newer, and a new configuration must complete a first successful publish within 2 days. `software-factory` is taken on npm by an unrelated project; the scope `@ai-software-factory` is the npm organization created for the project.

## Goals / Non-Goals

**Goals:**
- A release is deliberate, reviewed and verifiable, and nothing publishes as a side effect of a merge.
- No long-lived npm credential. The one long-lived secret (the release pull request token) cannot change workflows and is readable only on `master`.
- Conventional commits reach `master` without relying on contributor habit.

**Non-Goals:**
- Signed standalone binaries, a Homebrew or other channel, automatic releases on merge, a documentation site, and multi-package releases.

## Decisions

**1. release-please, in the shape of the maintainer's other repository.** Alternative: Changesets (used in another of the maintainer's repositories). Changesets fits multi-package repositories and hand-written notes; this is one package, the maintainer already runs release-please elsewhere, and a pull-request-title check is less work than a changeset file per pull request.

**2. Two manual workflows.** `release-prepare.yml` runs release-please with `skip-github-release` so it only opens or updates the release pull request (`workflow_dispatch` only, so it does not update on every push; the maintainer reruns it before releasing). `release-publish.yml` is `workflow_dispatch` only, must run from `master`, requires a confirmation input, finds the merged pull request labeled `autorelease: pending`, requires an approval from someone other than the author (or an administrator merge, logged as a warning), reruns the CI checks on the release commit, and then publishes.

**3. Publish order and retry.** Inside the `release` environment job: build, `npm publish` with provenance, then create the GitHub release at the release commit and flip the pull request label from pending to tagged. If a step fails, rerunning the workflow skips what is already done (a version already on npm is treated as published, a release that exists is edited, not recreated). npm goes first because an npm version cannot be unpublished or replaced, while a GitHub release can be retried. The verify job builds the archive without a dependency cache, so a poisoned cache cannot reach what is published (CodeQL flagged this on the first pull request run). Because code scanning also flags running code from a revision taken from another job's output in a write-capable workflow, the verify job checks out `master` and moves to the release commit only after proving it is a 40-character hash that is an ancestor of `master`.

**4. One package named `@ai-software-factory/software-factory`, command `software-factory`.** Users install once; a future UI ships inside this package as a subcommand, so upgrading is the only step. Splitting into several packages later would break that promise and counts as a major change. The npm organization `software-factory` is created by the maintainer.

**5. npm authentication through trusted publishing.** The workflow needs `id-token: write` in the publish job only, a recent Node and npm, and the trusted publisher configured on npm for this repository, the `release-publish.yml` workflow and the `release` environment. Provenance is attached automatically for a public repository. Alternative: a stored `NPM_TOKEN`; rejected because it is a long-lived credential that can publish anything.

**6. One-time placeholder bootstrap.** The maintainer publishes a minimal placeholder version from a temporary directory with `npm publish --access public`, deprecates it, and runs `npm trust github` for the repository, workflow and environment. Because a new trusted publisher must complete a first successful publish within 2 days, the `npm trust` step is run right before the first real publish, not earlier. These steps need the maintainer's npm login and two-factor authentication and are documented in `RELEASING.md`.

**7. Two environments.** `release-prepare` holds the release token, is limited to `master`, and has no reviewer. `release` runs the publish job, is limited to `master`, requires the maintainer as reviewer, and is the environment name npm trusts. PR workflows, forks and Dependabot cannot read either. zizmor continues to audit secret use.

**8. The release token.** A fine-grained personal access token owned by the maintainer, for this repository only, with Contents and Pull requests write and nothing else (in particular no Workflows permission, so it cannot alter workflow files), expiring within 90 days. Acting as the admin it could also merge past `gate`, which is why publishing is a separate act behind the `release` environment's approval: a bad commit landed with the token still cannot reach npm without the maintainer's approval. The prepare workflow fails closed with a clear message if the token is missing. Alternatives: a machine account or GitHub App (stronger, more setup), and the default token with a dispatched `ci` run (no secret, untested against the ruleset). Whether release-please also needs Issues write for its labels is verified on the first run.

**9. Conventional commits are enforced, not hoped for.** The ruleset's pull request rule allows squash only, and the repository's squash setting uses the pull request title as the commit title and the pull request body as the message, so a breaking-change footer or a release-as footer is typed in the pull request body. A title check runs in `ci.yml` as a job of `gate`, implemented as a small tested in-repo script (the title is passed through an environment variable, not interpolated into a shell line). `ci.yml` also runs when a title is edited, which reruns the full matrix; that costs a few runner minutes and keeps `gate` the only required check. Dependabot titles use `chore(deps-dev)` for development tools and `ci(deps)` for actions, and `fix(deps)` for the runtime dependency so a security update to it produces a patch release.

**10. Versioning.** The release configuration sets the initial version 0.1.0 and bumps the minor number for features and breaking changes below 1.0.0, with a manifest, no component in the tag, and a bootstrap commit so the first changelog starts clean. A vitest test checks these settings so a change cannot release 1.0.0 by accident. The first release PR appears once a feature or fix commit lands.

**11. Package metadata.** Remove `private`, add `repository`, `publishConfig.access: public`, and keep `files`. `CHANGELOG.md` is created by release-please. `RELEASING.md` documents the whole procedure, the placeholder bootstrap, token rotation and recovery.

**12. Settings applied with approval, in order.** Environments and the token first, then merge settings, then the ruleset update, then the npm steps; each GitHub settings change waits for the maintainer's explicit approval, as in the CI change.

## Risks / Trade-offs

- **The first real publish attempt found two latent bugs** (resolve and verify passed, the publish job failed before it reached npm): npm read the relative archive path `release/x.tgz` as a GitHub `user/repo` shorthand and tried to clone it, and the last step would have failed because `gh pr edit --add-label` refuses the not-yet-existing `autorelease: tagged` label. Both are fixed (absolute archive path; the labels REST API, which creates a missing label) and pinned by tests, and each step's script was run locally against a stubbed GitHub CLI and a real tarball. The first publish still failed before anything reached npm or GitHub, so it was safe to rerun.
- **The second attempt published to npm (with provenance, through trusted publishing) and then failed creating the GitHub release** with a bare `HTTP 403: Resource not accessible by integration`, although the token had `contents: write`. One report links this error to creating a release from a commit that is no longer the branch head, which is the case here once a later commit has merged. The step now creates the tag at the reviewed commit through the git refs API and the release on that existing tag, prints GitHub's whole answer (status line and permission headers) when a call is refused, and each call can be rerun because publishing skips what is done. The npm publish is not redone on a rerun, so the order (npm first, then GitHub) stays safe.

- [Token leak lets a bad commit land past the gate] → Minimal scope, no Workflows permission, branch-limited environment, 90-day expiry, and publishing behind a separate approval.
- [npm or Node version too old for trusted publishing] → The publish job pins a Node and npm that meet the documented minimums and checks the versions at start.
- [Release-please's pending label is not flipped because we skip its release step] → The publish workflow flips it, and the verification mode of a rerun checks the state.
- [The npm organization name is unavailable] → Fall back to a scope the maintainer owns; the name appears in `package.json`, the docs and the trusted-publisher setup only.
- [Trusted-publisher configuration expires unused] → Configure it immediately before the first release publish.
- [Squash body drops individual commit messages] → Intentional; the pull request body is the single place for footers.
- [Editing a title reruns the whole CI] → Accepted cost on a small repository.

## Migration Plan

1. Land the files on a branch and open a pull request (needs the maintainer's go-ahead to push); the first runs show whether the title check and the release configuration test pass.
2. Maintainer creates the npm organization, enables two-factor authentication, creates the token, and publishes the placeholder.
3. With approval, create the two environments, store the token, set the squash settings, update the ruleset to squash only.
4. Land a conventional change, run Prepare, review and merge the release pull request, then configure the trusted publisher and run Publish within 2 days; approve the environment.
5. Check the npm page for provenance and the GitHub release, then archive the change.
Rollback: delete the environments or the token, or revert the workflow files; nothing publishes without the manual workflow and approval.

## Open Questions

- Whether to attach the packed tarball to the GitHub release as an asset (a convenience, not a security property).
- Whether release notes should also be mirrored to the README or a docs page later.
