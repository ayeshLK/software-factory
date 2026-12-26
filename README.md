# software-factory

[![ci](https://github.com/ayeshLK/software-factory/actions/workflows/ci.yml/badge.svg?branch=master)](https://github.com/ayeshLK/software-factory/actions/workflows/ci.yml?query=branch%3Amaster)
[![npm](https://img.shields.io/npm/v/@ai-software-factory/software-factory)](https://www.npmjs.com/package/@ai-software-factory/software-factory)
[![license](https://img.shields.io/github/license/ayeshLK/software-factory)](LICENSE)

Turn a request into a reviewed pull request, using the [Claude Code](https://claude.com/claude-code) and [Codex](https://github.com/openai/codex) CLIs you already have. The factory plans the work, builds it task by task, verifies it, has a separate reviewer check it, and opens the pull request. **It never merges anything.**

```
request --> plan --> [ tests first --> build --> verify --> review ] per task --> pull request
              |                                                                       |
      you approve the plan                                                   you decide whether to merge
```

## Why you can trust a run

- **It opens a pull request for you to merge.** After it opens, `software-factory watch` can follow up on review comments and base-branch conflicts. [Pull request follow-up guide](docs/follow-up.md)
- **Tests come first.** For each task, a tester writes acceptance tests from the task's scenarios without reading the implementation. They must fail against the task's starting commit and pass once the code is in. A task that declares its interface is built with the tester and the coder working at the same time, each unable to read the other's files. The coder cannot change them, and nothing can change the plan once you have approved it.
- **The author does not review itself.** A separate reviewer role checks the diff. A named human approves every plan before coding starts. After the final checks pass, the factory opens the pull request without approval. Merging is the human gate.
- **A model only drafts the pull request text.** A read-only publisher proposes the title and description from your repository's own conventions. The factory validates the draft, adds verification results and effective risk, and alone pushes and opens the pull request.
- **A run cannot loosen its own rules.** The safety core of every prompt cannot be overridden, prompt files cannot change limits or budgets, and where a project's configuration is less strict than yours, the plan gate says so.
- **You can see what happened.** Every run leaves an append-only trace of events (metadata, not content) with a report of gates, failures and cost, and agents are given only an allow-listed set of environment variables, so secrets stay out.

See a real run, recorded end to end, in [docs/first-run.md](docs/first-run.md).

## Install

You need Node.js 22.12 or newer, git, and the Claude Code and/or Codex CLI installed and logged in. Linux and macOS are supported; on Windows use WSL.

```sh
npm install -g @ai-software-factory/software-factory
software-factory --help
```

## Upgrade

```sh
software-factory --version                                        # what you have
npm view @ai-software-factory/software-factory version            # the latest release
npm install -g @ai-software-factory/software-factory@latest       # upgrade
software-factory --version                                        # check it took
```

To move to or back to one version, name it: `npm install -g @ai-software-factory/software-factory@0.1.0`. What each release changed is in the [changelog](https://github.com/ayeshLK/software-factory/blob/master/CHANGELOG.md).

- **Your settings stay.** An upgrade replaces the program only. `~/.software-factory/` and each repository's `.software-factory/` are left as they are, and `init` never overwrites a config file. A new release may add settings; [docs/configuration.md](docs/configuration.md) lists them all.
- **Finish or reject runs first.** Runs are stored under `.git/factory/runs/`, and the factory does not promise that a run started by one version can be continued by another. Let runs that are waiting for you finish (`status` lists them), or give up on them with `reject`, before you upgrade.
- **The install is per Node.js version** when you use a version manager such as nvm or fnm. After switching Node versions, install again under the new one.
- **Permission errors** on a global install mean npm's global folder is not yours. Set an npm prefix in your home directory (`npm config set prefix ~/.npm-global`, then put `~/.npm-global/bin` on your `PATH`) instead of using `sudo`.
- **The Claude Code and Codex CLIs are upgraded separately**, with their own tools. The factory records their versions in every trace event, so a report can show which versions a run used.

## Quick start

From inside a git repository:

```sh
software-factory init                          # writes .software-factory/config.json
software-factory run "add a slugify helper"    # plan, build, verify, review, open a pull request
```

`init` looks for the Claude Code and Codex CLIs and writes a starter that fits what it finds: the roles spread over both providers when both are installed, or all on one when only one is. Before writing it makes one small call per role binding to confirm the model works (`--no-probe` skips this), and if neither CLI is found it asks which you use (`--harness claude|codex|both` answers in advance). `init --user` writes the same bindings to your own file instead of the repository's. Use `run --probe` at any time to check the bindings again; it also says whether tasks can be built in parallel on this machine. The plan is shown for your approval before any code is written. The optional [OpenSpec](https://github.com/Fission-AI/OpenSpec) CLI gives richer planning; without it the factory uses a built-in planner.

Planning starts with a conversation by default when stdin and stdout are attached to a terminal. Use `--headless` or set `planning.mode` to `"headless"` to skip the conversation. Either mode flag overrides the configured setting. Without a terminal, interactive planning falls back to headless with a notice. If you explicitly pass `--interactive`, the command requires a terminal.

Interactive planning opens a chat in the factory CLI by default. The planner's replies stream to your terminal, and you answer one line at a time at the factory prompt. On a terminal the chat uses colour to tell your text, the planner and errors apart; set `NO_COLOR` to any non-empty value to turn it off. When the plan is ready, type `/done` or press Ctrl-D to run the plan checks. If the checks fail and retries remain, the planner receives the problems in the same chat. When the checks pass, the run moves to plan approval.

Use `--planning-ui native` to open the harness's own interactive app for one run, or set `planning.ui` to `"native"` to make it your default. The `--planning-ui chat|native` flag overrides `planning.ui` and applies only to interactive planning.

## Commands

| Command | What it does |
|---|---|
| `init [--user] [--harness claude\|codex\|both] [--no-probe]` | Write a starter config fitted to the installed harnesses, for the repository or for you with `--user` |
| `run "<request>" [--interactive\|--headless] [--planning-ui chat\|native]` | Plan, build, verify, review and open a pull request |
| `watch [--once]` | Check enrolled pull requests across your repositories for follow-up work, or make one pass with `--once` |
| `status [<run>]` | Show one run, or list all runs |
| `approve <run>` / `reject <run>` | Let a run that stopped for a person continue, or give up on it |
| `reopen <run>` | Let a run that a call or time budget stopped continue with a fresh budget, then `approve` it |
| `resume <run>` | Continue an interrupted run |
| `finish <run> [--yes] [--discard]` | Remove a done or failed run's worktrees and local branches, keeping its history and commits. `--discard` also deletes uncommitted changes |
| `report [<run>] [--all] [--suggest]` | A run's timeline, or first-pass rate, failures per gate and cost across runs, with optional [tuning suggestions](docs/configuration.md#suggestions) |
| `serve [--port <n>]` | Serve a local, read-only dashboard for the repository's runs. See the [control-plane guide](docs/control-plane.md) |
| `prompts show <role>` | Print the assembled prompt for a role, layer by layer |
| `export <run>` / `archive <run>` | Write a redacted copy of a run |
| `archive-plan <run>` | After the run's pull request has merged, archive its OpenSpec plan in a second pull request |

Run `software-factory --help` for all options.

## Configuration

Settings live at two levels, and the project wins: `~/.software-factory/config.json` (yours, for every repository) and `<repo>/.software-factory/config.json`. Prompts are layered the same way, in a `prompts/` folder next to each. See [docs/configuration.md](docs/configuration.md) for roles, risk, budgets and prompts.

## Learn more

- [docs/first-run.md](docs/first-run.md): a real run, with its timeline and cost
- [docs/configuration.md](docs/configuration.md): every setting
- [openspec/specs/](openspec/specs): the behaviour the factory promises, as requirements and scenarios
- [CONTRIBUTING.md](CONTRIBUTING.md): build, test and contribute
- [RELEASING.md](RELEASING.md): how releases are made
- [SECURITY.md](SECURITY.md): reporting a vulnerability

## License

Apache License 2.0. See [LICENSE](LICENSE).
