# First real run

The first end-to-end session with real harnesses, recorded for the project's history. Re-run it with `npx tsx scripts/first-run.ts` (it builds a throwaway project, a local bare remote and a config, then runs the real CLI).

## Setup

| | |
|---|---|
| Planner | Claude Code, `sonnet` (headless) |
| Coder | Codex, `gpt-6.2-sol` |
| Reviewer | Claude Code, `sonnet` (acceptance tests and diff review) |
| Project | a 3-file Node project with `npm test` (`node --test`) |
| Request | add `src/text.js` with `slugify(text)` and `truncateWords(text, n)` |
| Policy | low `auto`, medium `human`, high `human_plus_reviewer` |
| Budgets | 30 calls, 2 retries per task |

**Stand-ins.** There was no GitHub here, so `gh pr create` was replaced by a local recorder; the push to a local bare remote was real. There was also nobody at a terminal, so the approval channel was a script that approved as `operator (scripted first run)` and printed what it was shown. Those two approvals (the plan, and the pull request, which the policy required at medium risk) are therefore not evidence about how people use the prompts. `gh pr create` against a real GitHub repository has still not been exercised.

## Result

The run completed in about two minutes: a valid two-task plan, both tasks accepted on the first attempt (acceptance tests red before the coder, green after, reviewer approved), final checks green, a pull request opened and not merged. The code it wrote is correct and its 10 tests pass when run again by hand. Cost was $0.26 on the Claude side; Codex reports tokens but no cost (188,725 in, 3,355 out in total).

```text
First-pass rate (accepted on the first attempt):
  planner           100% (1/1)
  reviewer (verify) 100% (2/2)
  coder             100% (2/2)
  reviewer (review) 100% (2/2)
Failures per gate: none
Cost: $0.2641 over 2 task(s), $0.1320 per task
```

Timeline, from `software-factory report <run>`:

```text
Run <run>
#1  2026-12-20T15:08:33.215Z  plan.attempt  planner claude/sonnet
#2  2026-12-20T15:09:00.033Z  plan.step ok  planner  $0.1085
#3  2026-12-20T15:09:00.043Z  gate planner-plan-dir-only ok
#4  2026-12-20T15:09:00.051Z  gate plan-valid ok
#5  2026-12-20T15:09:00.052Z  gate plan-purpose ok  <- #4
#6  2026-12-20T15:09:00.059Z  approval plan ok
#7  2026-12-20T15:09:00.103Z  task 1.1#1  attempt
#8  2026-12-20T15:09:13.011Z  task 1.1#1  step ok  reviewer claude/sonnet  $0.0792
#9  2026-12-20T15:09:13.018Z  task 1.1#1  gate privilege-reviewer-verify ok
#10  2026-12-20T15:09:13.349Z  task 1.1#1  gate red ok
#11  2026-12-20T15:09:32.633Z  task 1.1#1  step ok  coder codex/gpt-6.2-sol
#12  2026-12-20T15:09:32.634Z  task 1.1#1  gate spec-immutable ok
#13  2026-12-20T15:09:32.640Z  task 1.1#1  gate privilege-coder ok
#14  2026-12-20T15:09:32.971Z  task 1.1#1  gate verification ok
#15  2026-12-20T15:09:32.971Z  task 1.1#1  gate traceability ok
#16  2026-12-20T15:09:42.369Z  task 1.1#1  step ok  reviewer claude/sonnet  $0.0613
#17  2026-12-20T15:09:42.375Z  task 1.1#1  gate review ok
#18  2026-12-20T15:09:42.391Z  task 1.1#1  task.done ok
#19  2026-12-20T15:09:42.396Z  task 1.2#1  attempt
#20  2026-12-20T15:09:55.170Z  task 1.2#1  step ok  reviewer claude/sonnet  $0.0709
#21  2026-12-20T15:09:55.174Z  task 1.2#1  gate privilege-reviewer-verify ok
#22  2026-12-20T15:09:55.505Z  task 1.2#1  gate red ok
#23  2026-12-20T15:10:21.374Z  task 1.2#1  step ok  coder codex/gpt-6.2-sol
#24  2026-12-20T15:10:21.375Z  task 1.2#1  gate spec-immutable ok
#25  2026-12-20T15:10:21.380Z  task 1.2#1  gate privilege-coder ok
#26  2026-12-20T15:10:21.730Z  task 1.2#1  gate verification ok
#27  2026-12-20T15:10:21.730Z  task 1.2#1  gate traceability ok
#28  2026-12-20T15:10:30.627Z  task 1.2#1  step ok  reviewer claude/sonnet  $0.0526
#29  2026-12-20T15:10:30.631Z  task 1.2#1  gate review ok
#30  2026-12-20T15:10:30.648Z  task 1.2#1  task.done ok
#31  2026-12-20T15:10:30.649Z  plan.finalize ok
#32  2026-12-20T15:10:30.975Z  gate final-verification ok
#33  2026-12-20T15:10:30.975Z  gate final-traceability ok
#34  2026-12-20T15:10:30.987Z  risk
#35  2026-12-20T15:10:30.989Z  approval ship ok
#36  2026-12-20T15:10:31.027Z  shipped ok
#37  2026-12-20T15:10:31.033Z  session.check ok
#38  2026-12-20T15:10:31.033Z  task 1.1  session.check ok
#39  2026-12-20T15:10:31.033Z  task 1.1  session.check ok
#40  2026-12-20T15:10:31.034Z  task 1.1  session.check ok
#41  2026-12-20T15:10:31.034Z  task 1.2  session.check ok
#42  2026-12-20T15:10:31.034Z  task 1.2  session.check ok
#43  2026-12-20T15:10:31.034Z  task 1.2  session.check ok
```

All seven recorded sessions (five Claude, two Codex) were found by the session check and read by the tolerant readers.

## What the first attempt found

The first attempt at this run failed before any code was written, and it is the most useful result so far.

- **Agents cannot write under `.git/`.** Claude Code treats every path inside `.git/` as sensitive and refuses writes there even when `Write` is allowed. The factory kept run worktrees in `.git/factory/worktrees/`, so the planner (twice) could not create a single file and correctly refused to work around the restriction. No stub-based test could have shown this, and the earlier spikes ran in `/tmp`. Worktrees now live in the per-user data directory (`$XDG_DATA_HOME/software-factory/worktrees/<repo>-<hash>/<run>`); run state, which only the factory writes, stays under `.git/factory/`. The trace made the diagnosis quick: the failed step's session reference led straight to the transcript.
- **Reviewers list nitpicks on every task.** The reviewer approved both tasks but attached six "concerns" (no input validation for non-strings, an extra test file). With the rule "any concern raises risk", a clean low-risk change became medium and needed a human. Concerns now raise risk at a configurable threshold (`risk.mediumConcerns`, default 4 across the run), and the reviewer prompt reserves concerns for security, data loss, public interface changes and behavior the scenarios do not cover. This is tuned from one run; revisit with more traces.

## Not yet covered by a real run

- A retry or an escalation (every gate passed first time), the reviewer rejecting, and the coder being sent back.
- The OpenSpec planner with the real CLI inside a run.
- The `human_plus_reviewer` path with two real people, and `gh pr create`.
- Larger tasks: the sample was small enough that cost and time say little about real projects.

## Interactive planning in the factory CLI

Run `software-factory run "add a slugify helper"` from a terminal to start the default planning chat. The planner's replies stream in the factory CLI. Type each reply at the factory prompt and press Enter to send it. When the planner says the plan is ready, type `/done` or press Ctrl-D. The factory checks the plan before asking you to approve it. If a check fails and retries remain, the planner sees the problems in the same chat and you can continue the conversation.

To use the harness's own interactive app, pass `--planning-ui native` or set `planning.ui` to `"native"` in your configuration. In that app, exit the session when the planner says the plan is ready.

## Recorded interactive planning session (task 6.3)

A person ran `scripts/spikes/plan-smoke.ts --interactive` with Claude Code (`sonnet`) on a throwaway TypeScript repo, asking for "a small text helper module with slugify and truncateWords".

- The planner first explored the repository read-only (directory listing, `package.json`, `src/`), then asked **one** question, about the one thing that changed the interface: should `truncateWords` limit by word count or by characters on a word boundary. It offered both with a recommended default ("Max word count"), and the person's answer is reflected in the plan.
- It then wrote the plan and summarised it, the assumptions and the risk. The factory's check passed on the first attempt: three requirements with 10 scenarios, four tasks with dependencies, verification commands `npm test`, `npm run lint`, `npm run typecheck` (inferred from `package.json`), risk low, and five recorded assumptions (including that the repo has no `tsconfig.json` or eslint config, so task 1.1 adds them).
- Everything it wrote is under `openspec/` (`git status` showed only `?? openspec/`).
- Not covered: the same session with Codex as the planner.

