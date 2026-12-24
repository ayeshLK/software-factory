## Why

`software-factory init` writes the same fixed starter whatever the machine has. It binds the coder to Codex and the other roles to Claude Code, so a person who has only one of the two CLIs gets a file that fails at the first `run`. The starter also names models without checking that the account can use them, it has no `tester` binding although the tester role now exists, and `init --user` refuses to run outside a git repository although the user file does not belong to one. The starter is the first thing a new user meets, so it should work on the machine it is written on.

## What Changes

- `init` finds which harness CLIs are installed by running each one's version command, and writes a starter that fits: one that spreads the roles across both providers when both are installed, and one that uses only the installed provider when just one is. Both starters include a `tester` binding.
- `init --harness claude|codex|both` chooses the starter without detection.
- When neither CLI is found and `--harness` is not given, `init` warns and asks which harness the person uses. With no answer, or with no terminal, it stops with a message and writes nothing.
- Before writing, `init` makes one tiny read-only call per distinct role binding that the new file will set. If any call fails it lists each role with the reason and asks whether to write the file anyway; without a terminal it stops and writes nothing. `--no-probe` skips the calls and the output says the bindings were not checked.
- The project `init` takes the user file into account. When the user file already binds every required role, it writes a project file with no bindings. When the user file binds only some roles, it writes only the missing ones. When it binds none, it writes the starter bindings, as today, and the output says that the file now sets models for everyone who uses the repository.
- `init` says which starter it used and what was and was not checked. A single-provider starter adds a note that using both CLIs gives the reviewer a different provider from the coder.
- `init --user` works outside a git repository.
- The starter is written so that two concurrent `init` runs cannot overwrite each other or an existing file.
- `run --probe` reports whether a task can be built in parallel on this machine, and names what is missing when it cannot.
- Unchanged: `init` never overwrites an existing file; the configuration layers, their precedence and their validation; the planner, coder, reviewer, tester and publisher roles and their fallbacks.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `layered-configuration`: the starter files requirement now says what a starter contains and how it is chosen (installed harnesses, the `--harness` option, the question when none is found, the user file already in place), that it is probed before it is written, that `init --user` needs no repository, and that writing never overwrites.
- `role-execution`: `run --probe` reports whether parallel build is available.

## Impact

- Code: `src/cli.ts` (the `init` command, the starters, the `--harness` and `--no-probe` options, a terminal question), `src/harness/preflight.ts` (reused for detection and for the starter's probe), `src/config/load.ts` (read the user layer without a repository), the `--probe` report.
- Docs: `README.md` and `docs/configuration.md` (what `init` writes, the three starters, the options).
- Tests: `test/cli.test.ts` (detection, the question, the probe, the user file in place, `--user` outside a repository) with fake adapters; the suite stays hermetic.
- Users: no existing configuration file changes. A project file that already sets role bindings keeps working.
