# Releasing

Releases are deliberate. Merging a pull request never publishes anything: a release is **prepared** (a release pull request), **reviewed and merged**, and then **published** by a separate manual workflow that waits for the maintainer's approval.

```
 conventional PRs            Prepare release              review + merge
 merged to master  ----->  (manual workflow)  ----->  the release pull request
 (feat:, fix:, ...)         opens/updates it           (changelog + version)
                                                                |
                      npm package + GitHub release  <-----  Publish release
                      (with provenance)                  (manual, then approve
                                                          the `release` environment)
```

## Every release

1. **Land changes with conventional pull request titles** (`feat: ...`, `fix: ...`, and so on; a CI check enforces this). Merges are squash-only, so the title becomes the commit that decides the version.
2. **Run "Prepare release"** (Actions, Prepare release, Run workflow, branch `master`). It opens or updates the release pull request. It does not update on its own, so run it again after merging more changes. If nothing releasable has landed (only `docs:`, `test:`, `chore:` and similar), it opens nothing.
3. **Review the release pull request.** Check the version, the changelog entries, and that `package.json`, `package-lock.json` and `.release-please-manifest.json` agree.
4. **Merge it** (squash, as for any pull request). CI runs on it like any other pull request.
5. **Run "Publish release"** (Actions, Publish release, Run workflow, branch `master`) and tick the confirmation. It checks the release pull request was reviewed, reruns the CI checks on the release commit and builds the package.
6. **Approve the `release` environment** when the publish job waits for you. Only then does anything reach npm or GitHub.
7. **Check the result:** the npm page shows the new version with a provenance link, the GitHub release has the changelog, and the release pull request carries the `autorelease: tagged` label.

## Versions

- Versions come from the squashed commit titles: `feat` and `fix` (and `perf` and `revert`) appear in the changelog and release; `docs`, `test`, `chore`, `ci`, `build`, `style` and `refactor` alone do not trigger a release.
- Below 1.0.0, a feature **or** a breaking change raises the minor number (0.1.0 to 0.2.0) and a fix raises the patch number. The first release is 0.1.0. This is set in `release-please-config.json` and pinned by a test.
- Mark a breaking change with `!` in the title (`feat(planner)!: change the plan format`) or a `BREAKING CHANGE:` line in the pull request description.
- **Declaring 1.0.0:** open a pull request whose description ends with a line `Release-As: 1.0.0`. Squash merges use the pull request description as the commit message, so the line has to be in the description (text only in a commit that gets squashed away is lost). Check that the next release pull request proposes 1.0.0.
- Dependabot titles are conventional too: updates to the runtime dependency are `fix(deps)` (a security update releases a patch), development tools are `chore(deps-dev)` and actions are `ci(deps)`.

## One-time setup (the maintainer)

Nothing here is done by the workflows, and each GitHub settings step is applied only on purpose (see `docs/repository-settings.md`).

1. **npm organization.** Create the organization `ai-software-factory` on npmjs.com (free for public packages) and turn on two-factor authentication for your account.
2. **Placeholder package.** npm trusted publishing can only be configured for a package that already exists, so publish a tiny placeholder once from your own machine. In an empty temporary directory (not this repository) create a `package.json` with name `@ai-software-factory/software-factory`, version `0.0.1`, a description saying it is a placeholder, license `Apache-2.0` and the repository URL, plus a one-line `README.md`; then:
   ```sh
   npm login
   npm publish --access public
   npm deprecate "@ai-software-factory/software-factory@0.0.1" "Placeholder. Use a later version."
   ```
3. **Release token.** Create a fine-grained personal access token: resource owner is your account, repository access is **this repository only**, repository permissions are **Contents: read and write** and **Pull requests: read and write**, and **nothing else, in particular not Workflows** (without it a leaked token cannot change workflow files). Expire it within 90 days. Store it as the secret `RELEASE_PLEASE_TOKEN` in the `release-prepare` environment. If the first Prepare run fails while labelling the pull request, add **Issues: read and write**; that is the one permission not yet confirmed.
4. **Environments** (Settings, Environments): `release-prepare` (deployment branches: `master` only; no reviewers) holding the token, and `release` (deployment branches: `master` only; you as required reviewer, with "prevent self-review" off since you are the only reviewer).
5. **Merge settings and ruleset:** squash only, with the pull request title and description as the commit message; then apply the updated ruleset. See `docs/repository-settings.md`.
6. **Trusted publisher on npm, right before the first real release.** A new trusted publisher configuration expires if its first successful publish does not happen within 2 days, so do this step only when you are about to run "Publish release" for the first time (after step 4 of "Every release"). In the package's settings on npmjs.com, or with `npm trust` (npm 11.15 or newer and two-factor authentication), configure GitHub Actions with: repository `ayeshLK/software-factory`, workflow file `release-publish.yml`, environment `release`, and permission to publish: tick **`npm publish`** under Allowed actions (the workflow runs a plain `npm publish`, and it is not on by default). Check `npm trust github --help` for the exact flags; they are not exercised by this repository's tests. Field values are case sensitive and npm does not validate them when saving.

7. **After the first successful publish, lock the package down.** In the package's settings on npmjs.com, set Publishing access to "Require two-factor authentication and disallow tokens". Trusted publishing keeps working, and no token can publish any more.

After the first real release the placeholder is just an old, deprecated version. Later releases need none of the steps above.

## When something goes wrong

- **Publish failed part way:** run "Publish release" again. It skips what is already done (a version already on npm, a release that already exists at the reviewed commit) and continues. It refuses if a release already exists at a different commit.
- **A bad version reached npm:** published versions cannot be replaced. Fix forward with a new release and mark the bad one with `npm deprecate`.
- **"Expected exactly one merged release pull request":** none is labelled `autorelease: pending` (run Prepare release and merge its pull request) or more than one is (finish or close the older release pull request).
- **Prepare release says the token is required, or fails to authenticate:** the token is missing, expired or revoked. Create a new one as in step 3 and update the environment secret.
- **Publish release is refused creating the tag or release ("Resource not accessible by integration"):** the workflow token seems unable to create a tag at a commit whose workflow files differ from `master`'s, which happens once a workflow change has merged after the release commit (the cause is not documented by GitHub, only observed). Publish soon after merging the release pull request. If it still happens, push the tag once by hand with your own credentials (`git tag vX.Y.Z <release commit>`, `git push origin vX.Y.Z`; check that the commit is on `master`) and run "Publish release" again: it reuses a tag at the reviewed commit and only creates the release and the label. The npm part is already done on a rerun.
- **npm refuses to publish (authentication or "not a trusted publisher"):** the trusted publisher is missing, expired, or does not match the repository, workflow file name or environment name exactly.

## The release token

- It is the only long-lived secret in the release path. npm uses short-lived identity from the workflow run, so no npm token is stored anywhere.
- It is limited to this repository, cannot change workflows, expires within 90 days (set a calendar reminder to rotate it) and is readable only by the manual Prepare job on `master`.
- It acts as you, so it carries your administrator bypass of the ruleset. That is why publishing is a separate step behind the `release` environment's approval: a bad commit landed with a leaked token still cannot reach npm without your approval. If you suspect a leak, revoke the token in your account settings at once and review recent merges.
