## 1. Resolve the base

- [x] 1.1 Add the base resolution to `src/workspace/git.ts`: fetch `origin <base>` with a 30 second limit and no prompting, return the commit, whether it came from `origin` or the local branch, the number of local commits left out and a fixed reason when it fell back; use it in `createWorkspace` for runs, and leave the `fromRemote` path of the archive flow strict. Verified by tests in `test/workspace.test.ts` for a local base that is behind, ahead and diverged (the run starts from `origin/<base>` and the local branch is unchanged), no remote, an unreachable remote and a fetch past its limit.
- [x] 1.2 In `startRun` in `src/orchestrator/drive.ts`, print how many local commits were left out or that `origin` could not be reached, and record the `run.base` event with the source, commit, count and reason. Verified by a test in `test/cli.test.ts` that starts a run in a repository whose remote is ahead of its clone and checks the run's base commit, the output and the event, and that the event holds no text.

## 2. Docs

- [x] 2.1 Update the "Base branch" section of `docs/configuration.md` to say a run starts from the fetched `origin/<base>` when the remote is reachable, what is left out, and what happens without a remote or offline.

## 3. Check

- [x] 3.1 Run `npm run ci` and `openspec validate --specs --strict`, and check the end-to-end fixtures that use a bare remote still start from the expected base.
