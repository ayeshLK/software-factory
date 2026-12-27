# Contributing

Thank you for helping. This page covers building the project, the checks every change must pass, and how pull requests are made.

## Set up

Node.js 22.12 or newer and npm.

```sh
npm install
npm run build
node dist/cli.js --help
```

## Checks

```sh
npm run ci   # build, typecheck, lint, test, license headers, dependency licenses
```

| Script | Purpose |
|---|---|
| `npm run build` | Compile `src/` to `dist/` |
| `npm run typecheck` | Type-check sources, tests and scripts |
| `npm run lint` | ESLint (also forbids spawning processes outside `src/platform`) |
| `npm test` | Run the test suite |
| `npm run license:check` / `license:fix` | Check or add the Apache license header on source files |
| `npm run deps:check` | Fail on dependency licenses incompatible with Apache-2.0 |

Every source file carries the Apache-2.0 license header; `npm run license:fix` adds it.

A test run puts its temporary files in one `software-factory-tests-*` folder in the system temp directory and removes it when the run ends. Set `SOFTWARE_FACTORY_KEEP_TEST_TMP=1` to keep a test run's temporary folder; the run prints its path.

## Pull requests

Pull request titles must be conventional commit titles (`feat: ...`, `fix(cli): ...`, `docs: ...`). Merges are squash-only, and the title decides the next version, so choose the type with care: `feat` and `fix` release, `docs`, `ci`, `chore` and `test` do not. See [RELEASING.md](RELEASING.md) for how releases are made.

Behaviour changes are specified first with [OpenSpec](https://github.com/Fission-AI/OpenSpec): the requirements the factory promises live in `openspec/specs/`, and a change that alters them goes through `openspec/changes/`.

## Layout

```
src/            factory source (src/platform wraps process spawning and file watching)
test/           tests
scripts/        repository tooling (license headers, dependency license check)
docs/           design notes and harness findings
openspec/       specs, design and tasks for the factory itself
```

## Repository health

CI, the scheduled checks and the OpenSSF Scorecard run on every change to `master`:

[![ci](https://github.com/ayeshLK/software-factory/actions/workflows/ci.yml/badge.svg?branch=master)](https://github.com/ayeshLK/software-factory/actions/workflows/ci.yml?query=branch%3Amaster)
[![scheduled checks](https://github.com/ayeshLK/software-factory/actions/workflows/scheduled.yml/badge.svg)](https://github.com/ayeshLK/software-factory/actions/workflows/scheduled.yml)
[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/ayeshLK/software-factory/badge)](https://scorecard.dev/viewer/?uri=github.com/ayeshLK/software-factory)
[![last commit](https://img.shields.io/github/last-commit/ayeshLK/software-factory/master)](https://github.com/ayeshLK/software-factory/commits/master)
