## Context

`runCommands` runs each pinned command verbatim. The red check appears three times in `src/pipeline/loop.ts`: tests built in parallel with the code, tests requested during a task, and tests written before the coder. The factory is technology agnostic and has no way to ask a project's runner for particular files.

## Goals / Non-Goals

**Goals:** a faster red check; each new test file shown to fail without the implementation and pass with it.

**Non-Goals:** making verification faster; selecting single tests inside a file; package or class selectors (`{testDirs}` and the like); a setting in `.software-factory/`.

## Decisions

- **The command comes from the plan.** The spec allows only commands a person approved at the plan gate, so a config setting was rejected. The planner takes it from the project's own documentation.
- **Which files.** The test files this task added or changed that exist and claim at least one of the task's scenarios. Helpers and fixtures claim none, so they are never run on their own. With no such file, the full check runs.
- **One run per file.** One run over all files gives one exit status, so a single failing file would cover for the rest.
- **Red and green with the same command.** A runner that finds no tests in a file often exits with an error, which would look red. Such a file also fails once the code is there, so requiring a pass afterwards exposes it. A control run on an older test file was considered; it shows the command works, but not that it selects the new file.
- **Fall back, do not stop.** When the green run fails for a file, the factory runs today's red check (full commands, task's starting commit plus the tests) and takes its answer. The result is never weaker than today's.
- **Paths are quoted** for the shell, one path per run.
- **Failures are read as today.** Each failing run goes through `classifyRed` when the task declares an interface, so a missing tool or unrelated missing module still stops the run.

## Risks / Trade-offs

- A command that always fails makes every new file look red → the green run fails too, and the full check decides.
- A command that runs more than the file it is given (ignoring the path) is as weak as today and no faster → visible at the plan gate; not detected.
- A task with many test files repeats the build once per file → still far below a full suite for the usual one to three files. To be measured before release.
- A file that only gained tests still holds passing ones, so it fails as long as one new test fails → same as today's level for that file.

## Open Questions

- Do any of this repository's tests need `npm run build` first? If so, the command documented in `AGENTS.md` includes it.
