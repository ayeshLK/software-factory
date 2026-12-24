## 1. The setup command in the plan

- [x] 1.1 Add an optional single setup command to the plan contract and read it from a `## Setup` section of `design.md` with the verification reader; reject more than one command with a problem that names the section
- [x] 1.2 Pin it in the run at approval, with the person's edit winning, and show it at the plan gate apart from the verification commands
- [x] 1.3 Add the `## Setup` instructions to the planner's core prompt layer, and check a prompt file cannot override them

## 2. Setting up the worktree

- [x] 2.1 Add a setup step that runs the pinned command once in the run's worktree with the allow-listed environment and the verification time limit, and records the outcome in the run
- [x] 2.2 Compare `git status --porcelain` before and after, and stop the run with a fixed reason when the setup changed a tracked file or left an unignored untracked one
- [x] 2.3 Call it from the driver before the first task: stop for a person on failure or timeout with a fixed reason and the output in `evidence/setup.txt`, run it again on `approve` after a failure, skip it when recorded done, and skip it for follow-up rounds
- [x] 2.4 Trace a `setup` gate with only its outcome and the fixed reason

## 3. The tester's directory and the red check

- [x] 3.1 Cut the tester's directory after the setup, linking the worktree's `node_modules` when it exists, and keep the link out of the directory's commit
- [x] 3.2 Change `classifyRed`'s missing-tool reason to the fixed sentence naming the command, the missing tool and the plan's setup command, with the output only in evidence

## 4. Tests and docs

- [x] 4.1 Test plan parsing and the gate: a setup declared, none, more than one, edited at the gate, and not among the verification commands
- [x] 4.2 Test the setup step with fake commands in a throwaway repository: success, failure, timeout, tracked change, unignored untracked file, resume, approve after failure, none declared, no output in the trace, and no setup for a follow-up round
- [x] 4.3 Test the export link and `classifyRed` for a missing tool, including that the reason holds no output
- [x] 4.4 Test that the planner prompt carries the setup instructions and that a prompt file cannot remove them
- [x] 4.5 Document the `## Setup` section, when to declare it, and what stops a run, in the docs that describe the plan format and the pinned commands
- [x] 4.6 Run `npm run ci` and `openspec validate --specs --strict`
