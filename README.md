# software-factory

[![ci](https://github.com/ayeshLK/software-factory/actions/workflows/ci.yml/badge.svg?branch=master)](https://github.com/ayeshLK/software-factory/actions/workflows/ci.yml?query=branch%3Amaster)
[![scheduled checks](https://github.com/ayeshLK/software-factory/actions/workflows/scheduled.yml/badge.svg)](https://github.com/ayeshLK/software-factory/actions/workflows/scheduled.yml)
[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/ayeshLK/software-factory/badge)](https://scorecard.dev/viewer/?uri=github.com/ayeshLK/software-factory)
[![last commit](https://img.shields.io/github/last-commit/ayeshLK/software-factory/master)](https://github.com/ayeshLK/software-factory/commits/master)
[![license](https://img.shields.io/github/license/ayeshLK/software-factory)](LICENSE)
[![node](https://img.shields.io/badge/node-%3E%3D22.12-brightgreen)](package.json)

A spec-driven control plane that automates the development loop (plan, build, verify, review, ship) on top of the agent harnesses you already use: Claude Code and Codex.

Status: early development. Specs live in `openspec/specs/`; the design behind them is in `openspec/changes/archive/2026-12-20-software-factory-foundation/`.

## Prerequisites

- Node.js 22.12 or newer and npm
- Linux or macOS. Windows is not supported (the factory runs verification commands through `sh` and stops them by process group); use WSL
- [Claude Code](https://claude.com/claude-code) and/or [Codex](https://github.com/openai/codex) CLI, installed and logged in
- git
- Optional: the [OpenSpec](https://github.com/Fission-AI/OpenSpec) CLI (the factory has a built-in planner without it)

## Install

Not on npm yet. Once released, the package is `@ai-software-factory/software-factory` and installs the `software-factory` command:

```sh
npm install -g @ai-software-factory/software-factory
software-factory --help
```

## Run from source

```sh
npm install
npm run build
node dist/cli.js --help
```

## Configuration

Settings live at two levels, with the project winning: `~/.software-factory/config.json` (yours, for every repository) and `<repo>/.software-factory/config.json`. User prompts go in `~/.software-factory/prompts/` and project prompts in `<repo>/.software-factory/prompts/`. `software-factory init` writes a starter file (`init --user` for yours). See [docs/configuration.md](docs/configuration.md).

## Development

Pull request titles must be conventional commit titles (`feat: ...`, `fix(cli): ...`, `docs: ...`); merges are squash-only and the title decides the next version. See [RELEASING.md](RELEASING.md) for how releases are made.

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

## Layout

```
src/            factory source (src/platform wraps process spawning and file watching)
test/           tests
scripts/        repository tooling (license headers, dependency license check)
docs/           design notes and harness findings
openspec/       specs, design and tasks for the factory itself
```

## License

Apache License 2.0. See `LICENSE`. Every source file carries the license header; `npm run license:fix` adds it.
