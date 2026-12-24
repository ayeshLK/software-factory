## Context

`init` is a few lines in `src/cli.ts`: it resolves the repository, picks the target path (`--user`, `--config` or the project file), refuses if the file exists, and writes one fixed `STARTER_CONFIG`. The repository lookup runs before the command switch for every command except `watch` and `serve`, so `init --user` outside a repository fails with a message about runs. The check that a bound harness is installed lives in `src/harness/preflight.ts`: each adapter's `version()` runs `<cli> --version` with a timeout, and with `probe` set one tiny read-only call is made per distinct `harness:model` binding. `run --probe` uses it. The adapters report whether they can keep a step from reading a directory through `canDenyRead()`, which decides whether a task can be built in parallel.

The layers are merged role by role, the project file last. A run needs a planner, coder and reviewer from some layer; the tester and publisher fall back to the reviewer.

## Goals / Non-Goals

**Goals:**
- A starter that works on the machine it is written on, whichever of the two CLIs is installed.
- Starter model IDs that are checked against the account before they are written.
- No change for anyone who already has configuration files.

**Non-Goals:**
- Per-role reasoning effort. The binding is `{ harness, model }` and stays so; effort is a follow-up that needs both adapters to pass it through.
- Installing a CLI, logging in, or choosing models by cost.
- Changing precedence, merging, validation or the plan gate's loosening comparison.

## Decisions

### Detection runs each CLI's version command, in parallel

`init` uses the same `version()` the pre-run check uses, for both adapters at once, so a missing CLI costs one timeout and not two. It is local and makes no model call. It finds a CLI on `PATH` only; a CLI under another name or path is reached with `--harness`, which skips detection. Installed does not mean logged in: that is what the probe finds.

### The three starters

IDs were checked with one small call each on 2026-12-24.

| Role | Both CLIs | Claude Code only | Codex only |
|---|---|---|---|
| planner | claude `claude-opus-5-6` | claude `claude-opus-5-6` | codex `gpt-6.3-astra` |
| coder | claude `claude-sonnet-5-6` | claude `claude-sonnet-5-6` | codex `gpt-6.2-sol` |
| tester | claude `claude-haiku-5-5` | claude `claude-haiku-5-5` | codex `gpt-6.1-terra` |
| reviewer | codex `gpt-6.3-astra` | claude `claude-opus-5-6` | codex `gpt-6.3-astra` |

In every starter the reviewer is a different model from the coder, and where both providers exist it is a different provider. The tester is bound explicitly in all three, so the role is visible and changes without learning the fallback. Budgets stay as they are (`maxCalls` 60, `maxRetriesPerTask` 3). Model IDs go stale, which is why the check below exists; the tests use fake adapters and never depend on an ID being live.

### Nothing found: ask, and stop if there is no answer

With neither CLI and no `--harness`, `init` warns and asks `claude`, `codex` or `both` on the terminal. Any other answer, an empty answer or end of input is no answer. Without a terminal there is nobody to ask, so it stops at once. In both cases the error names `--harness`, and no file is written. A chosen harness that is not installed is written with a warning, because the person may install it next.

### The project starter reads the user layer

The project `init` reads the user file (and nothing else) to see which of the required roles it binds, and writes bindings only for the roles it does not. The tester is written whenever bindings are written. When the user file binds all three required roles, the project file is `{}`: it is valid, loads with defaults, and sets nothing. It must not set a list such as `risk.sensitivePaths` to `[]`, because a list replaces the default as a whole and an empty one would drop the protected paths. An unreadable or invalid user file stops `init` with the existing error that names it, since writing a project file on top of a broken user file would hide the real problem.

When the project file receives bindings, the output says that the file now sets models for everyone who uses the repository and that `init --user` keeps them personal. This is the cost of one-step setup on a fresh machine, and it is stated and not hidden.

### The check runs before the file is written, on what will run

After the starter is chosen and before any write, `init` builds the effective bindings and runs the existing pre-run check with the probe on. For a project file with no bindings that is the user file's bindings; otherwise it is the starter's. A failure is listed as role, harness, model and reason. With a terminal `init` asks whether to write anyway; without one it stops with exit code 2. `--no-probe` skips the calls and the output says the bindings were not checked. The existence check comes first so that an existing file fails fast, before any call is made.

### Writing is a single exclusive create

The file is created with the exclusive-create flag and an `EEXIST` is reported as "already exists, not overwritten". That replaces the separate existence check and write, so two concurrent runs cannot both write.

### `init --user` skips the repository lookup

The repository lookup moves after the `--user` branch, so the user starter is written from the user's factory directory alone. The project starter still needs a repository and keeps its error.

### The probe reports parallel build

`run --probe` already makes the per-binding calls. It additionally asks the tester's and the coder's adapters whether they can restrict reads and prints one line: available, or sequential with the role, harness and what is missing (`bwrap`, and `socat` for Claude Code on Linux). It is a report, not a failure: a machine that cannot build in parallel still runs.

## Risks / Trade-offs

- **A project file can pin models.** On a machine with no user file the project file gets bindings, and a committed file then sets them for teammates. The output says so. The alternative, always writing a repository-only file, was rejected because it adds a second command to the first run.
- **Same command, different files.** The result depends on the user file. The output names the case it used, and tests cover each case.
- **Starter IDs go stale or are not available to an account** (one Claude model needs usage credits on some accounts). The check lists such a role before anything is written, and the starter's models are in one table in the code.
- **Real calls at `init`.** At most four small calls, billed like `run --probe`. `--no-probe` avoids them.
- **Asking needs a terminal.** The terminal flag already exists in the CLI environment; tests inject answers.

## Migration Plan

No migration. Existing files are never touched. Documentation lists the three starters and the new options.
