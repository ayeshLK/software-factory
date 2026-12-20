# software-factory

A spec-driven control plane that automates the development loop (plan, build, verify, review, ship) on top of the agent harnesses you already use: Claude Code and Codex.

Status: early development. Specs live in `openspec/specs/`; the design behind them is in `openspec/changes/archive/2026-12-20-software-factory-foundation/`.

## Prerequisites

- Node.js 22.12 or newer and npm
- Linux or macOS. Windows is not supported (the factory runs verification commands through `sh` and stops them by process group); use WSL
- [Claude Code](https://claude.com/claude-code) and/or [Codex](https://github.com/openai/codex) CLI, installed and logged in
- git
- Optional: the [OpenSpec](https://github.com/Fission-AI/OpenSpec) CLI (the factory has a built-in planner without it)

## Install and run from source

```sh
npm install
npm run build
node dist/cli.js --help
```

## Development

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
