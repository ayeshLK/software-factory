## Context

`runCommands` runs each pinned command verbatim. The red check appears three times in `src/pipeline/loop.ts`: tests built in parallel with the code, tests requested during a task, and tests written before the coder. The factory is technology agnostic and has no way to ask a project's runner for particular files.

## Goals / Non-Goals

**Goals:** a faster red check; each new test file shown to fail without the implementation and pass with it.

**Non-Goals:** making verification faster; selecting single tests inside a file; package or class selectors (`{testDirs}` and the like); a setting in `.software-factory/`.

## Decisions

- **The command comes from the plan.** The spec allows only commands a person approved at the plan gate, so a config setting was rejected. The planner takes it from the project's own documentation.
- **Which files.** The test files this task added or changed that exist and claim at least one of the task's scenarios. Helpers and fixtures claim none, so they are never run on their own. With no such file, the full check runs.
- **One run per file.** One run over all files gives one exit status, so a single failing file would cover for the rest.
- **Targeted runs happen in a throwaway copy**, so nothing the command writes or stages reaches the worktree. The full fallback copies the commit the task started from, which is kept through a stop.
- **Red and green with the same command.** A runner that finds no tests in a file often exits with an error, which would look red. Such a file also fails once the code is there, so requiring a pass afterwards exposes it. A control run on an older test file was considered; it shows the command works, but not that it selects the new file.
- **Fall back, do not stop.** When the green run fails for a file, the factory runs today's red check (full commands, task's starting commit plus the tests) and takes its answer. The result is never weaker than today's.
- **Only plain file names reach the shell.** Quoting cannot be made safe for every template, because a command may already quote the placeholder. So a task with a test file named with anything outside letters, digits and `._/@+-`, or starting with another character than a letter, digit or `_`, runs the full check.
- **Failures are read as today.** Each failing run goes through `classifyRed` when the task declares an interface, so a missing tool or unrelated missing module still stops the run.

## Risks / Trade-offs

- A command that always fails makes every new file look red → the green run fails too, and the full check decides.
- A command that runs more than the file it is given (ignoring the path) is as weak as today and no faster → visible at the plan gate; not detected.
- A task with many test files repeats the build once per file → still far below a full suite for the usual one to three files. To be measured before release.
- A file that only gained tests still holds passing ones, so it fails as long as one new test fails → same as today's level for that file.

- Targeted runs and the fallback use the same throwaway copy as the parallel red check, with its limits: `node_modules` is linked from the worktree, so a runner that writes there writes to the live one, and other ignored setup outputs, such as `.venv`, are not in the copy. A command that cannot start stops the run; a missing library in a task without an interface could still read as red in the fallback. Fixing this belongs to the copy itself.

## Open Questions

None. Measured here: one test file takes 1.4s (13s for a heavy one) against 292s for the suite, and tests need no build first.
