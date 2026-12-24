## Context

A run works in a git worktree cut from the base branch. Untracked folders such as `node_modules` are not in it. The tester of a parallel task works in a git-free export of that worktree (`exportTree`), which links `node_modules` from the worktree only if one exists at export time. Verification commands are written into `design.md` by the planner, shown at the plan gate, edited or approved by a person, and then pinned in the run (`pinnedCommands`); after that the plan is frozen by a content hash.

In the failed run the worktree had no `node_modules` at export time. The coder began `npm ci` in the worktree at the same moment the tester's red check ran `npm run build`, which stopped with `tsc: not found`. `classifyRed` rightly called that an environment problem, but its reason read "build could not run".

## Goals / Non-Goals

**Goals:**
- Dependencies are installed in the worktree before any agent or the red check needs them, with no race.
- The command that installs them is approved by a person, like every other command the factory runs.
- A missing-tool failure tells the person what to do.

**Non-Goals:**
- Linking dependency folders of other ecosystems (`.venv`, `vendor`). Only `node_modules` is linked today and stays so.
- Re-running setup when a lockfile changes mid-run.
- Caching installs across runs, or sharing one install between worktrees.
- Changing how verification commands are chosen or approved.

## Decisions

### The setup command is part of the plan, not of the configuration

A configuration file cannot hold it. The project file is committed to the repository, so a command there would run on anyone's machine that starts a run, with network access, before any person has looked at it. Verification commands avoid this because the person approves them at the plan gate, and prompt files and configuration cannot change them. The setup command is held to the same bar: it is a `## Setup` section in `design.md`, shown at the gate, editable there, pinned at approval, and covered by the plan's content hash afterwards. This is how "user-set" is met: it is the person who approves it, for each run.

Alternative considered: a `setup` field in the user file only. It is trusted, but it cannot know each repository, and one global command would be wrong for most of them.

### One command, one section

`## Setup` takes one bullet, `- <name>: \`command\``, parsed by the same reader as `## Verification`. A second bullet is a plan problem, so the setup is one visible command. Chaining is the author's business inside the command. The section is optional: a plan without it behaves exactly as today.

### When it runs

The plan gate approves, the run moves to `building`, and before the first work item the factory runs the setup once. The outcome is recorded in the run (`setup: done`), so `resume` and `approve` after a later stop do not run it again; a failed setup is recorded as not done and runs again on `approve`. It runs in the run's worktree, with `buildEnv` (the allow-list the pinned commands use) and the verification time limit. It does not run in the tester's export. The export is cut afterwards and links the worktree's `node_modules`.

A follow-up round reuses the worktree and does not run setup again; the install is already there.

### What setup may leave behind

A setup that writes tracked files (a lockfile rewrite) or untracked files that git does not ignore would put install output into a commit by the task's `git add -A`. After the command, the factory compares `git status --porcelain` with the status before it. Any difference stops the run with a fixed reason. A repository that does not ignore `node_modules` hits this on the first run and the message says so.

### Trace and evidence

The trace holds a `setup` gate with `ok` and a fixed reason, nothing else. The command's output tail goes to `evidence/setup.txt`, the way the red check's output goes to its evidence file. No file contents or output reach the trace, and the allow-listed environment keeps secrets out of the command.

### Red check reason

`classifyRed` keeps its classification but changes the reason for the missing-runner case to a fixed sentence: a tool the pinned command needs is missing from the tester's directory, and the plan's setup command is where dependencies are installed. The last output line stays in the evidence detail only.

### Planner prompt

The core prompt layer's plan contract gains a line for `## Setup`: declare the install when the repository needs one to build (a lockfile next to a manifest), prefer the lockfile-exact form, and omit the section when nothing needs installing. This is in the core layer, which prompt files cannot override.

## Risks / Trade-offs

- An install adds minutes to the start of every run in such a repository. The cost is once per run, and the alternative is a race that fails the run.
- A planner that forgets the section gets the old behaviour. The red check's new reason names the fix, and the planner prompt asks for the section.
- A setup command is arbitrary code with network access. It runs only after a person approves the plan, with the allow-listed environment, and is covered by the plan's content hash. Nothing else can set it.
- `git status` before and after cannot see changes to ignored files, so an install that rewrites ignored files is not caught. That is intended: ignored files never reach a commit.

## Open Questions

None. Linking other ecosystems' dependency folders is a later change if wanted.
