# Proposal

## Why

The project has no way to cut a release. The package is private at version `0.0.0`, there is no changelog or tag, no way to publish to npm, and the commit history carries no machine-readable intent for versions. Releases should be deliberate and verifiable (the maintainer has run this shape in another repository), and an npm publish must not depend on a stored long-lived npm credential.

## What Changes

- Add two manual workflows, in the same shape as the maintainer's other release setup: **Prepare release** (release-please opens or updates a release pull request, and never tags or publishes) and **Publish release** (runs only from `master`, requires confirmation, re-verifies the reviewed release pull request, reruns the CI checks, then creates the GitHub release and publishes to npm).
- Publish to npm as `@ai-software-factory/software-factory` (command `software-factory`) through npm trusted publishing with provenance, so no npm token is stored. The first version on npm is a one-time manual placeholder, because trusted publishing can only be configured for a package that already exists.
- Keep the release credential, a fine-grained personal access token that can open pull requests but not change workflows, in a branch-limited environment; publishing runs in a second environment that requires the maintainer's approval.
- Make the package publishable: remove `private`, add `repository` and public access, release configuration and manifest, `CHANGELOG.md` and a `RELEASING.md`.
- Require conventional commits on `master`: squash-only merges, a pull-request-title check that is part of the required `gate`, and conventional prefixes on Dependabot pull requests (no release for development tools and actions, a fix for the runtime dependency).
- Versions stay below 1.0.0 (first release 0.1.0; features and breaking changes raise the minor number) until the maintainer declares 1.0.0.
- Repository settings (environments, merge methods, ruleset update) and the npm and token setup are applied or done only with the maintainer's explicit approval, as in the earlier CI change.

## Capabilities

### New Capabilities
- `release-management`: how releases are prepared, reviewed, published to GitHub and npm, and what protects publishing (separate manual steps, required approval, no stored npm credential, versioning rules).

### Modified Capabilities
- `repository-quality-gates`: the aggregate check also covers the pull-request-title check, merges to the default branch are squash-only with a conventional title, and the secrets rule allows the release credential only in the manual, `master`-only release workflows.

## Impact

- New files under `.github/workflows/` (Prepare and Publish), release-please config and manifest, `CHANGELOG.md`, `RELEASING.md`; edits to `ci.yml` (title check in `gate`), `dependabot.yml`, `package.json`, `README.md`, `docs/repository-settings.md` and `.github/rulesets/master.json`.
- GitHub settings change only on approval: two environments, the merge-method restriction, squash message settings, and the ruleset update.
- Maintainer-only steps: create the `ai-software-factory` npm organization, create the token and store it in its environment, publish the placeholder, and configure the trusted publisher.
- Contributors must use conventional pull-request titles.
- Out of scope: signing release artifacts beyond npm provenance, a standalone binary release, automatic releases on merge, changelog hosting.
