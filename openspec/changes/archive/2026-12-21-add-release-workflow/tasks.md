# Tasks

## 1. Package and release configuration

- [x] 1.1 Make the package publishable: remove `private`, add `repository`, `publishConfig.access: public`, and confirm `files` still limits the archive to `dist`, `assets`, `LICENSE` and `README.md`
- [x] 1.2 Add `release-please-config.json` and `.release-please-manifest.json` (node release type, initial version 0.1.0, minor bump below 1.0.0, no component in the tag, bootstrap commit at the current `master`)
- [x] 1.3 Add a test that fails if the release configuration loses the initial version, the below-1.0.0 rule or the manifest, and check it runs in `npm run ci`

## 2. Conventional commits enforced

- [x] 2.1 Add the pull-request-title check script with tests (accepts conventional titles, rejects others, passes the title through an environment variable, never through shell interpolation)
- [x] 2.2 Add the title-check job to `ci.yml`, run `ci` on edited pull request titles, and add the job to `gate` (skip accepted off pull requests, like dependency review)
- [x] 2.3 Set Dependabot title prefixes: `chore(deps-dev)` for development dependencies, `fix(deps)` for the runtime dependency and `ci(deps)` for actions
- [x] 2.4 Update `.github/rulesets/master.json` to allow squash merges only

## 3. Release workflows

- [x] 3.1 Look up and verify the commit SHAs of the release-please action and any other new action, and read their inputs at the pinned SHAs
- [x] 3.2 Add `release-prepare.yml`: manual, release-please with `skip-github-release`, token from the `release-prepare` environment, fail-closed guard for a missing token, least-privilege permissions
- [x] 3.3 Add `release-publish.yml`: manual, `master` only, confirmation input, reviewed-release-pull-request check, CI checks rerun, then a job in the `release` environment that builds, publishes to npm with provenance (only that job has `id-token: write`), creates the GitHub release and flips the release label; rerun skips completed steps
- [x] 3.4 Pin every action by SHA with a version comment and run zizmor over the new workflows until it reports no findings

## 4. Documentation

- [x] 4.1 Write `RELEASING.md`: the release steps, versioning rules and how to declare 1.0.0, the placeholder bootstrap and the 2-day trusted-publisher window, recovery after a failed publish, and token rotation
- [x] 4.2 Update the README (install command for `@ai-software-factory/software-factory`, the `software-factory` command) and `docs/repository-settings.md` (environments, merge settings, the release token, the ordered setup steps)

## 5. Verification

- [x] 5.1 Run `npm run ci`, `openspec validate --strict` and zizmor locally; verify the title-check script against sample titles
- [x] 5.2 With the maintainer's approval, push a branch and open a pull request; fix whatever the first runs report until `gate` is green

## 6. Setup and first release (each GitHub settings step needs the maintainer's explicit approval; npm and token steps are done by the maintainer)

- [x] 6.1 Maintainer creates the `ai-software-factory` npm organization, enables two-factor authentication, and publishes the placeholder version of `@ai-software-factory/software-factory`, then deprecates it
- [x] 6.2 Maintainer creates the fine-grained token (this repository only, Contents and Pull requests write, no Workflows, 90-day expiry); with approval, create the `release-prepare` and `release` environments (limited to `master`; the latter requires the maintainer as reviewer) and store the token in `release-prepare`
- [x] 6.3 With approval, set the squash merge settings (title from the pull request title, message from the body) and apply the updated ruleset after the merged pull request has passed `gate`
- [x] 6.4 After a conventional feature or fix lands, run Prepare, review and merge the release pull request, configure the trusted publisher on npm, then run Publish within 2 days and approve the environment
- [x] 6.5 Check the npm page for the provenance link and the GitHub release, and that the label and changelog are right

## Workflow follow-up

- Archive the change after 6.5, and revisit the open questions (release tarball asset, notes mirroring) after the first release.
