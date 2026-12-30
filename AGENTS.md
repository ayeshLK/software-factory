# AGENTS.md

Instructions for AI coding agents working on this repository. For what the project is and how to use it, read [README.md](README.md); for human contributors, [CONTRIBUTING.md](CONTRIBUTING.md). This file holds what an agent cannot infer from the code.

## Setup and checks

- Node.js 22.12 or newer and npm. TypeScript (strict, ESM, `NodeNext`): relative imports end in `.js`, for example `from "./approval/channel.js"`.
- `npm install`, then **`npm run ci`** before every commit. It runs build, typecheck, lint, tests, license headers and dependency licenses, and must pass.
- To run one test file: `npx vitest run test/<name>.test.ts`. Tests need no build first. A plan's `## Red check` section uses this command.
- Tests use Vitest in `test/`. Use the helpers in `test/support/e2e.ts`; they give each test a throwaway repository and home directory. Keep tests hermetic: no reads or writes of the real home directory, and no network.
- Linux and macOS only. The factory runs commands through `sh` and stops them by process group.

## Code rules (enforced, so do not work around them)

- **Every source file starts with the Apache-2.0 license header** (`npm run license:fix` adds it, and `npm run license:check` verifies it). Do not edit the header text.
- **Spawn processes only through `src/platform`.** ESLint forbids `child_process` anywhere else.
- **No direct LLM API calls.** The factory drives the Claude Code and Codex CLIs, nothing else.
- Dependency licenses must be compatible with Apache-2.0 (`npm run deps:check`). Do not add a dependency without a clear need.
- Model IDs come from the harnesses' own documentation, not from memory. Check a binding with `run --probe` or a tiny call.
- Configuration lives in `.software-factory/` (project) and `~/.software-factory/` (user). Do not use `.factory`; Factory's `droid` CLI uses `~/.factory/`.

## Safety invariants

The factory exists to make agent work safe, so changes here are held to a higher bar. Never weaken these without an approved change to the specs:

- A run never merges anything; it stops at an opened pull request.
- Approval comes from policy and people, never from a model. Plans need human approval whatever the policy says.
- The core prompt layer cannot be overridden, and prompt files cannot change limits, budgets, allow-lists or verification commands.
- Agents receive only an allow-listed environment. Never pass secrets to them, and never write secrets or file contents into the run trace (it holds metadata only).
- Acceptance tests are written by the tester from the plan, without sight of the implementation, and are fixed before the coder's work is accepted. The coder cannot change them or the approved plan.

## Specs

The behaviour the factory promises is specified with [OpenSpec](https://github.com/Fission-AI/OpenSpec) in `openspec/specs/`. A change to behaviour starts as a change under `openspec/changes/` (proposal, design, delta specs, tasks), is implemented against its tasks, and is archived afterwards. Run `openspec validate --specs --strict` after touching specs. A new capability's Purpose must be written by hand after archiving.

## Pull requests and releases

- PR titles are conventional commits (`feat:`, `fix(cli):`, `docs:`, `ci:`, `chore:`, `test:`). Merges are squash-only and the title becomes the commit message, so pick the type deliberately: only `feat` and `fix` release.
- Never edit `CHANGELOG.md`, `.release-please-manifest.json` or the package version by hand. release-please owns them (see [RELEASING.md](RELEASING.md)).
- Do not merge pull requests, and do not push or open one unless you were asked to.
- Workflows in `.github/workflows/` follow the repository's rules: every action is pinned by full commit SHA with a version comment; no `pull_request_target`; no secrets on pull-request triggers; least-privilege `permissions`. Tests in `test/release-config.test.ts` pin the release workflows.
