# Configuration

## Where configuration lives

Configuration is JSON, read from two places, and the project's file wins:

| Level | File | Prompts |
|---|---|---|
| Built in | the defaults | shipped with the factory |
| User | `~/.software-factory/config.json` | `~/.software-factory/prompts/` |
| Project | `<repo>/.software-factory/config.json` | `<repo>/.software-factory/prompts/` |

Put what belongs to you in the user file (which harness and model each role uses, your budgets, your redaction patterns) and what belongs to the repository in the project file (risk paths, the base branch, the prompt directory). Every repository then inherits your settings and only says where it differs.

- `SOFTWARE_FACTORY_HOME` moves the user directory (the default is `~/.software-factory`).
- `software-factory init` writes a starter project file and `software-factory init --user` writes the user file. Neither overwrites an existing file. See [What `init` writes](#what-init-writes).
- `--config <file>` is read in place of the repository's own project file; your user file still applies underneath it.
- When the repository is your home directory, both levels name the same folder and the file is read once.
- Run state (`.git/factory`) and run worktrees are not configuration and do not move.

### What `init` writes

`init` chooses its starter from the harness CLIs it finds (`claude --version` and `codex --version`), or from `--harness claude|codex|both`, which skips the search. Every starter binds the planner, coder, tester and reviewer, and the reviewer is always a different model from the coder.

| Role | Both CLIs | Claude Code only | Codex only |
|---|---|---|---|
| planner | Claude `claude-opus-5-6` | Claude `claude-opus-5-6` | Codex `gpt-6.3-astra` |
| coder | Claude `claude-sonnet-5-6` | Claude `claude-sonnet-5-6` | Codex `gpt-6.2-sol` |
| tester | Claude `claude-haiku-5-5` | Claude `claude-haiku-5-5` | Codex `gpt-6.1-terra` |
| reviewer | Codex `gpt-6.3-astra` | Claude `claude-opus-5-6` | Codex `gpt-6.3-astra` |

- **Nothing found.** `init` warns and asks `claude`, `codex` or `both`. With no answer, or with no terminal, it stops with an error naming `--harness` and writes nothing. An answer for a CLI that is not installed writes the starter, notes that it was not checked, and leaves the check to `run --probe`.
- **The check.** Before writing, `init` makes one small read-only call per distinct binding. A failure is listed with its role, harness, model and reason (a model that needs usage credits, say), and with a terminal you are asked whether to write the file anyway; without one `init` stops. `--no-probe` skips the calls and the output says the bindings were not checked.
- **The project file.** `init` reads your user file first. If it already binds the planner, coder and reviewer, the project file is `{}` and the check runs on your user file's bindings. If it binds only some roles, the project file gets the rest. If you have no user file, the project file gets the starter bindings, which then apply to everyone who uses the repository; `init --user` keeps them in your own file instead.
- **No repository needed.** `init --user` works anywhere. The project `init` needs a git repository.
- Model IDs go stale or differ by account, which is why `init` checks them. Change a binding by editing the file.

### How the layers combine

Sections merge field by field, and the three role bindings merge role by role, so a file only has to say what it changes. A list (such as `risk.sensitivePaths`) is replaced as a whole, not merged. The merged result is validated once, and an error names the file that set the bad value; a setting no file sets says where it can go. Here the user sets the roles and budgets once, and the project changes only the reviewer and the risk paths:

```jsonc user
{
  "roles": {
    "planner": { "harness": "claude", "model": "opus" },
    "coder": { "harness": "codex", "model": "gpt-6.2-sol" },
    "reviewer": { "harness": "claude", "model": "sonnet" }
  },
  "budgets": { "maxCalls": 60, "maxRetriesPerTask": 3 }
}
```

```jsonc project
{
  "roles": { "reviewer": { "harness": "codex", "model": "gpt-6.2-sol" } },
  "risk": { "sensitivePaths": ["**/auth/**", "db/migrations/**", ".software-factory/config*"] }
}
```

### When a project is less strict than you

A repository you clone can set its own risk thresholds and budgets, and the project always wins. So that this is never a surprise, the plan gate lists every setting where the project is less strict than the same setting in your user file, and the trace records it (a `config.loosened` event):

- a larger budget (calls, retries, elapsed time, step time `budgets.maxStepMs`, command time `budgets.maxCommandMs`) or a higher risk threshold;
- a sensitive path pattern from your list that the project no longer has.
- enabling follow-up, accepting comments from everyone, checking more often, shortening the settle time, or allowing more follow-up rounds.

It only compares settings your user file actually sets, and it is a notice, not a block. The plan gate itself cannot be switched off by any configuration: a named person approves every plan before code is written, and a run only ever opens a pull request.

### The folder was renamed

Earlier prototypes used `.factory/` for the project folder. It is now `.software-factory/` at both levels, because another agent tool already keeps its own files, including a `config.json`, in `~/.factory/`. The old folder is not read; if it holds the only configuration the factory says where to move it. The user prompt directory also moved, from `~/.config/software-factory/prompts` to `~/.software-factory/prompts`.

Configuration is read from your own checkout and home directory, never from a run's branch, so a run cannot change the rules it is running under. Because a merged pull request could change the rules for *future* runs, the factory treats any change to `.software-factory/config*` and to the prompt directory as high risk.

Every `json` example below is a complete configuration and is checked against the schema by the test suite; the layering example is checked by merging the two files.

## Minimum

The three role bindings are required.

The `policy` setting was removed. You must delete it from every configuration file that sets it before the factory can load the configuration.

```json
{
  "roles": {
    "planner": { "harness": "claude", "model": "opus" },
    "coder": { "harness": "codex", "model": "gpt-6.2-sol" },
    "reviewer": { "harness": "claude", "model": "sonnet" }
  }
}
```

## Role binding

Each of `planner`, `coder` and `reviewer` is bound to a harness (`claude` or `codex`) and a model. The model is passed to the harness CLI as given. Any role can use either harness. The optional `tester` and `publisher` use the reviewer's binding unless you bind them. The tester writes the acceptance tests and decides which old tests a plan retires; the reviewer reads the diff and filters pull request comments and cannot write files. The publisher is described below, under [Pull request text](#pull-request-text).

Use model IDs from the harnesses' own documentation, and check a binding works with a tiny call before a long run (`run --probe` does this for every binding). On a ChatGPT-account Codex login, for example, `gpt-6.2-sol` works and the bare name `sol` does not. Claude Code accepts the aliases `opus`, `sonnet` and `haiku`.

Only named humans can approve plans or decide whether a blocked run should continue.

## Planning

`planning.mode` sets the preferred planning mode. It accepts `"interactive"` for a requirements conversation or `"headless"` for planning without a conversation. It defaults to `"interactive"`. The `planning` section merges field by field across the user and project files.

`planning.ui` applies to interactive planning. It defaults to `"chat"` for a conversation in the factory CLI. Set it to `"native"` to use the harness's interactive terminal UI.

```json
{
  "roles": {
    "planner": { "harness": "claude", "model": "opus" },
    "coder": { "harness": "codex", "model": "gpt-6.2-sol" },
    "reviewer": { "harness": "claude", "model": "sonnet" }
  },
  "planning": { "mode": "interactive", "ui": "native" }
}
```

### Run titles

A plan can carry a short name for its run in a `## Title` section of `proposal.md`, and both planners are told to write one. The factory removes terminal control characters and surrounding whitespace, and uses the result when it is one line of 1 to 100 characters. A missing or unusable title never fails the plan, and a long one is not shortened.

The first line of the summary at the plan gate shows the title, or says why there is none. You can edit it there like the rest of the plan. If you approve a plan that still has no usable title, the terminal asks for one; press Enter to skip it. The title is saved with the run when you approve, and a title you type is not written into the plan files.

### Task scenario coverage

Add `(covers: <id>, ...)` at the end of a task line in `tasks.md` to declare the scenarios the task covers. Use a scenario ID such as `slugify-text/punctuation-and-case`, or use a requirement ID such as `slugify-text` to cover all its scenarios. A requirement ID comes from its heading, lowercased, with runs of characters outside `a-z` and `0-9` replaced by hyphens and leading and trailing hyphens removed. A scenario ID joins the requirement ID and the scenario heading slug with a slash.

For example, `- [ ] 1.1 Implement slugify (covers: slugify-text) (depends: none)` covers all scenarios for “Slugify text”. The `covers` and `depends` markers can appear in either order. Omitting `covers` leaves the task with no declared coverage. The plan summary lists the expanded scenario IDs under each task that covers them.

Both planners reject plans with uncovered scenarios, unknown `covers` IDs, or any `covers` marker on a `(verify-only)` task. The factory checks coverage before showing the plan for approval and again before approving the current files. Each error names the scenario, ID, or task to fix.

If you upgrade while a run is awaiting plan approval, use `software-factory status <run>` to find its worktree, add the missing `covers` markers to the plan's `tasks.md`, and run `software-factory resume <run>` to return to the plan gate. Runs with already approved plans can continue with their original task lists.

### Tasks that only verify

Every task in a plan goes through the same pipeline: the tester writes tests that must fail, then the coder makes them pass. A task that changes nothing, such as "run the project's checks and confirm they pass", has nothing to test, so the pipeline cannot finish it. Plans should not contain such tasks, because the factory runs the pinned verification commands itself before it opens a pull request, and the planner is told so.

For the rare task that truly changes nothing, end its line in `tasks.md` with `(verify-only)`, for example `- [ ] 3.1 Confirm the generated docs match the checked-in copy (verify-only)`. The factory then runs no reviewer or coder step for it: the pinned commands decide, a failure waits for a person straight away (no agent could repair it), and the commands may not leave any file changed. The plan summary you approve marks these tasks. The marker does not excuse a task from tests: every scenario in the plan must still be claimed by a test before anything ships. A plan that is already approved cannot be edited, so a run stuck on such a task needs a new plan.

A task's id, the word after its checkbox, may not contain `/` or `\`, as the factory uses it in file names.

### Directions for one role

Indented lines under a task give a direction to one role:

```
- [ ] 1.1 Add the time limit to each agent step (covers: step-limit)
  - [coder] Read the limit once, where the step starts.
  - [tester] Assert that a step still running at the limit receives SIGKILL.
```

The coder is given the task line and the `[coder]` lines, the tester the task line and the `[tester]` lines, and the reviewer all of them. Write one direction per line. Required behavior belongs in scenarios or the task line, where both roles see it. The plan summary you approve shows the tagged lines. A tagged line with any other tag, one that is not indented under a task, or one whose text wraps onto the next line is rejected. The reviewer is also given the plan's `design.md` and is held to it.

### Who writes tests

Only the tester creates, changes or deletes tests. A test file the coder creates is removed, and a change to an existing test is undone and fails the attempt.

When the reviewer finds a test missing or too weak, it asks the tester, not the coder. Each request names the scenario, `[tester]` line or follow-up request it tests; a request that names none is not passed on. The tester works in a private copy that cannot read the implementation, and sees the requests but not the diff or the review comments. This happens once per task: a second request stops the run for you, as does a harness that cannot restrict reads.

### When the checks fail

When the verification commands fail after the coder's step, the reviewer is asked who is at fault before anything else happens. If it is the code, the coder gets the output and the reviewer's note.

If a test is at fault, the tester corrects it without asking you, once per task, in a private copy that cannot read the implementation. The reviewer has to name the test file and either say it cannot run, or quote both the plan and the test line that contradicts it; the factory checks the quotes and passes nothing else of the reviewer's on. When accepted lines are taken out or replaced, a second model (the planner's, or another one different from the reviewer's) is shown only the plan's words and the two versions, and must prefer the new one. The pull request lists the changed lines and is at least medium risk.

The run stops and keeps the task's work when the reviewer cannot tell, when what it says cannot be checked, when the blind check does not prefer the new version, or when the tester's round is used up. It does the same when a review asks for tests a second time; `--fault test` then has the tester add what was asked for. Then you answer:

```sh
software-factory approve <run> --fault code --note "what to do"   # the coder carries on
software-factory approve <run> --fault test                       # the tester corrects its tests, without seeing the code
software-factory approve <run> --fault both                       # the tester first, then the coder
software-factory approve <run>                                    # start the task again from its last commit
```

After a stop for checks that ran out of time, the plain `approve <run>` does something else; see [Checks that ran out of time](#checks-that-ran-out-of-time).

A follow-up round whose accepted requests are all about tests has no coder. There `--fault code` is refused, `--fault both` acts as `test`, and the stop message and `status <run>` offer `--fault test|both`.

If you answer `test` or `both` and the tester cannot be kept from the implementation, the run stops again without running it. The review's requested tests and your note are kept across this stop, and a new note replaces the earlier one. A kept note goes to the coder only if the answer it came with was `code` or `both`.

If the run's worktree changed while it waited, `--fault` is refused. The reviewer's reasons are in the run's evidence folder, and `report --all` counts judgements and how often you overruled them. Each failed check costs one extra reviewer call. A merge of the base branch is not judged.

#### Checks that ran out of time

When the only commands that failed in a task's or a follow-up build's verification ran out of time, no model can say who is at fault, so the reviewer is not asked. The run stops at once and keeps the task's work, and the reason names the commands, the limit and `budgets.maxCommandMs`. A merge of the base branch is the exception: it is handled as any failed merge check.

```sh
software-factory approve <run>                                    # run the checks again on the kept work
software-factory approve <run> --fault code --note "what hangs"   # the coder carries on
software-factory approve <run> --fault test                       # the tester corrects its tests, without seeing the code
software-factory approve <run> --fault both                       # the tester first, then the coder
```

If the limit was too low, raise `budgets.maxCommandMs` in your configuration, then approve. The plain `approve <run>`, also from the dashboard, renews the task's retries and runs the verification commands with the current limit before any agent step. Their result is handled as for any verification: if they pass, the work is reviewed; if they only time out again, the run stops as before. If a command hangs because of a fault, name it with `--fault`; the output of the timed-out command is in the run's evidence folder.

If the run's worktree changed while it waited, the checks are not run on it. The plain `approve <run>` says so and starts the task (or the follow-up round) again, after saving the work in a snapshot (a follow-up round: in a git stash). `--fault` is refused.

#### A conflict with the design

A reviewer can ask for something the plan's `design.md` rules out. In a plan task, a coder that answers review comments can leave the code as it is and reply `CONFLICT: design.md, "<line>"`. The factory checks that the line is a whole line of the approved design, runs the verification commands, and asks the reviewer to reconsider. A reviewer that withdraws lets the run go on. A reviewer that insists, or gives a reply that cannot be used, stops the run and keeps the task's work. An unusable reply does so only for a line you have not settled: for a line you kept earlier, it counts as a failed attempt under the ordinary retry rules, without another conflict stop. The stop message and `status <run>` show the design line and the contested request. Then you answer:

```sh
software-factory approve <run> --keep-design   # drop the contested request; other changes still go to the coder
software-factory approve <run> --take-review   # the coder makes the change, although it departs from the design
software-factory approve <run>                 # start the task again from its last commit
```

Either flag renews the task's retries. With `--keep-design` and no other change asked for, the work is checked and reviewed again without a coder step. A change you take is checked like any other, and the coder still cannot change a protected test. The flags are refused if the run's worktree changed while it waited, and cannot be combined with each other or with `--fault`. The dashboard's approve button starts the task again.

Your decision holds for the rest of the task, also if it is started again: its coder, reviewer and judge are told the line and the decision, and the accepted change when you took the review. If a reviewer insists on a line you kept, the request is dropped without a stop.

The run's pull request lists each reconsidered conflict under `### Conflicts with the design`: the task, the design line, the contested request (the reviewer's, or else the comments the coder answered) and how it ended (withdrawn by the reviewer, design kept, review taken, or task started again). The line and the request are fenced, so they neither render nor mention anyone, and each is cut to 500 characters. A conflict does not change the risk level by itself.

#### What the coder said last

When a task, a follow-up round or a follow-up base merge stops for you, for any reason but a budget, the factory keeps the reply of its last coder step, or the step's error when it failed. The stop message and `status <run>` show it under a label that says whose words they are and names the file, `evidence/<task>-coder-last.txt` in the run directory (`<task>` is the task id, `follow-up` or `follow-up-merge`). A reply is the coder's own claim: the factory does not check it. The first 1,500 characters are shown; the file holds the rest. A follow-up round also keeps the step when its push then stops for you, and `watch` prints a stop it drives a follow-up into. `resume --no-prompt` names the file but leaves the text out, since its output may be saved.

Nothing is kept when no coder step ran or the factory cancelled the last one. The text is shown only while the run waits on that stop. After `approve --fault`, a stop that comes before another coder step shows the earlier text again.

### Declaring an interface

A task line can end with `(interface: src/slug.ts exports slugify, truncate; src/text.ts exports words)`: the files the task creates or changes and the names they export, with names only and no signatures. The planner writes it for tasks that add something other code or tests import. Both the tester and the coder see it and are told to use exactly those paths and names, and the plan gate shows it under the task. A marker on a `(verify-only)` task or one with an entry that has no path or no name is rejected. To drop a marker, edit `tasks.md` at the plan gate before approving.

A task with an interface is built in parallel: the tester writes its tests in a private copy of the task's starting commit, while the coder works in the run's worktree, and neither can read the other's files. The factory checks the tests fail against the starting commit as soon as the tester finishes, checks that each declared path holds each declared name once the coder finishes, then copies the tests into the worktree and runs the pinned commands on the result. A task without a marker and a follow-up round run the tester first and the coder second, so to keep a task in sequence, remove its marker at the plan gate. A verify-only task runs neither: the factory runs its pinned commands and nothing else.

Parallel building needs both harnesses to be able to keep a step from reading a directory, including from the commands it starts. Claude Code needs `bwrap` and `socat` on Linux, and Codex needs `bwrap`; macOS has what they need built in. Where either is missing the whole run is built in sequence and the trace says why. Codex takes read restrictions from a profile file in its home directory, so for a parallel step the factory writes a short-lived `factory-*.config.toml` there and removes it when the step ends.

### Setting up the worktree

A run works in a fresh git worktree, which has none of the dependencies your repository installs (for a Node project, no `node_modules`), so a build or test command cannot run there. A plan can say how to prepare it with an optional `## Setup` section in `design.md`, written like a verification command and limited to one command, which may run for as long as `budgets.maxCommandMs` allows:

```md
## Setup

- install: `npm ci`
```

The plan gate shows it above the verification commands, and you can edit it there like the rest of the plan. Once you approve, the factory runs it once in the worktree before the first task, with the same restricted environment and time limit (`budgets.maxCommandMs`, see [Budgets and retries](#budgets-and-retries)) as the verification commands, and records that it ran, so resuming or approving a later stop does not run it again. It is not a verification command, and neither a configuration file nor a prompt file can set it: only a plan you approve can. The planner is told to write the section when the repository needs an install and to leave it out when it does not.

The run stops for a person, with the output in `evidence/setup.txt`, when the command fails or times out, and `approve` runs it again. It also stops when the command changes a tracked file or leaves a file that git does not ignore, because that would end up in a task's commit; the factory discards what it left. Make the command write only ignored paths, as `npm ci` does when `node_modules` is in `.gitignore`. A task built in parallel gets the worktree's `node_modules` linked into the tester's private copy, so the first red check can run the installed tools. When a pinned command fails there because a tool is missing, the stop reason says so and points at this section.

### Running only the new tests in the red check

Before the code exists, the factory checks that a task's new tests fail. By default it runs all your verification commands for this, which is slow with a large test suite. A plan can declare one command that runs a single test file:

```markdown
## Red check

- test: `npx vitest run {testFiles}`
```

The planner adds it when your project documents how to run one test file, so say that in `AGENTS.md` or `CLAUDE.md`, with any build step the tests need. You see it at the plan gate and can edit it there.

The factory puts one test file at a time where `{testFiles}` stands. Every new test file that claims a scenario of the task must fail, and the same command must pass for it once the code is there. That second run shows the command really picks the file up. If it does not pass, the factory runs the full red check on the task's starting commit and goes by that. It also runs the full check when a test file's name holds anything but letters, digits and `._/@+-`. Verification and the final checks always run your full commands.

## Pull request text

The title and description of the pull request a run opens are drafted by the **publisher**, a read-only role. It reads the repository's own conventions (`AGENTS.md`, `CONTRIBUTING.md`, `.github/pull_request_template.md`, when they exist), so a repository that wants conventional commit titles gets them without any setting here. It has no credentials and no write access: it replies with a title and a description, and nothing else.

The factory does everything that acts. It checks the draft with fixed rules: the title is one line, at most 100 characters, with no surrounding spaces; neither the title nor the description declares a breaking change (`!` before the colon, or `BREAKING CHANGE`), because only a person may; the description is at most 4000 characters. A draft that fails is sent back once with the problem named. The factory then pushes the branch and opens the pull request itself. The description it opens starts with the publisher's words, followed by the verification results, risk and tasks, which the factory writes and the publisher cannot change.

If the publisher fails, runs out of call budget, or cannot produce a valid draft twice, shipping goes on: the pull request opens as `chore: <plan name>` with a note that the text was not drafted, and the run's output says so. `chore` never causes a release by accident; rename the pull request when you want one. The archive pull request is never drafted: its title is always `docs(openspec): archive <change>`.

```json
{
  "roles": {
    "planner": { "harness": "claude", "model": "opus" },
    "coder": { "harness": "codex", "model": "gpt-6.2-sol" },
    "reviewer": { "harness": "claude", "model": "sonnet" },
    "publisher": { "harness": "claude", "model": "haiku" }
  },
  "pullRequest": { "titlePattern": "^(feat|fix|docs|chore)(\\([a-z0-9-]+\\))?: .+" }
}
```

- `roles.tester`: optional; without it the tester runs on the reviewer's harness and model.
- `roles.publisher`: optional; without it the publisher runs on the reviewer's harness and model.
- `pullRequest.titlePattern`: optional regular expression the drafted title must match, for repositories that want the rule enforced and not just described. A title that does not match is sent back once, then replaced by the fallback.

The factory opens the pull request without approval. The person merging it can review the description and correct the title before merging. Squash merges use the title as the commit message.

## Pull request follow-up

Set `followUp` in the user or project configuration. Omitted fields inherit the user setting when present and otherwise use the defaults below.

| Setting | Default | Meaning |
|---|---|---|
| `enabled` | `true` | Enables follow-up for runs with open pull requests. |
| `pollMinutes` | `5` | Minutes between checks. Use a positive number. |
| `settleMinutes` | `10` | Minutes to wait after the newest unhandled comment before acting on comments. Use a nonnegative number. |
| `maxRounds` | `3` | Number of rounds allowed on a pull request before a person must approve more. Use a nonnegative whole number. |
| `comments` | `trusted` | Accepts only people with write access and GitHub App bots. Set to `everyone` to accept anyone who can comment. |


### After the pull request merges: `archive-plan`

With the OpenSpec planner, a run's pull request carries the approved plan still in `openspec/changes/<change>/`; the run does not archive it, because archiving merges the plan's delta specs into `openspec/specs/` and that should happen only once the code has landed. After you merge the pull request, run `software-factory archive-plan <run>`. It reads the pull request's state through `gh` and refuses unless it is merged (it says whether it is still open, was closed, or could not be read), fetches the base branch, and archives the plan on a fresh branch `factory/<run>-archive`. The factory computes and records the effective risk of the archive, then opens a second pull request without approval. A person merges it.

It works only on a run that is `done` and has a pull request. Running it again after the archive has merged says the plan is already archived and changes nothing. With the built-in planner there is nothing to archive and it says so. `status <run>` reminds you while a finished OpenSpec run's plan is not yet archived.

```json
{
  "roles": {
    "planner": { "harness": "claude", "model": "opus" },
    "coder": { "harness": "codex", "model": "gpt-6.2-sol" },
    "reviewer": { "harness": "claude", "model": "sonnet" }
  }
}
```

### When the final checks block a run

Before opening a pull request, the factory re-runs your verification commands and the scenario check on the run's branch. Every plan scenario must be claimed by some test, and tests you already had count, so a scenario a plan carries forward does not need a new test. Claims of ids that are not in the plan are judged only where the run added them, compared with the commit the run started from: a claim that a test file already made is left alone, even when the run changed the file, and so is claim-like text in files it never touched (a parser's fixtures, say). The same applies to the check after each task. Scenarios covered only by existing tests are listed in the trace. If a check fails, nothing is shipped: the run waits for a person and prints each problem. A claim that is not in the plan is listed with the files that make it.

Fix the problem in the run's worktree (`software-factory status <run>` shows its path), commit it on the run's branch, then `approve <run>`; or `reject <run>` to give up. The branch and the trace stay in place either way. You can also `approve` without changing anything: the factory notices that the branch is exactly as it was when the checks failed (same head commit, no new uncommitted changes), warns you, and runs the checks again. That helps when the cause was outside the branch, such as an older factory version that you have since upgraded or a tool missing from the environment, and the run is blocked again, with the same explanation, if they still fail.

If a scenario is unclaimed, the factory prints the claim line to add to its test. Use your test language's comment syntax, commit a test for each unclaimed scenario on the run's branch, then run `software-factory approve <run>`.

If the problem is `scenario:` text that is not a claim, inside a test file the run changed (a parser's fixture, for example), the message names the file. Reword the text so it no longer reads as `scenario:` followed by an id, for instance `"scenario" + ": a-b/c"`, commit it, and approve.

### Computed risk

```json
{
  "roles": {
    "planner": { "harness": "claude", "model": "opus" },
    "coder": { "harness": "claude", "model": "sonnet" },
    "reviewer": { "harness": "claude", "model": "sonnet" }
  },
  "risk": {
    "sensitivePaths": ["**/auth/**", "**/payments/**", "db/migrations/**", ".github/workflows/**", ".software-factory/config*"],
    "promptDir": ".software-factory/prompts",
    "mediumDiffLines": 300,
    "highDiffLines": 1000,
    "mediumRetries": 2,
    "highRetries": 6,
    "mediumConcerns": 4
  }
}
```

Risk rises when: a changed path matches `sensitivePaths` (high; the defaults cover auth, security, secrets, migrations, CI, Dockerfiles, Terraform and the factory's own config), a file under `promptDir` changed (high), a dependency file changed (medium), the reviewer raised `mediumConcerns` or more concerns while approving, across the run (medium; default 4, because reviewers list a few nitpicks on nearly every task), or the diff or the number of retries crosses a threshold. The effective risk is the higher of the risk declared in the plan and the risk computed by the factory. The trace records all three values, and the pull request description states the effective risk. Setting `sensitivePaths` replaces the default list, so copy any defaults you still want.

## Budgets and retries

```json
{
  "roles": {
    "planner": { "harness": "claude", "model": "opus" },
    "coder": { "harness": "codex", "model": "gpt-6.2-sol" },
    "reviewer": { "harness": "claude", "model": "sonnet" }
  },
  "budgets": { "maxCalls": 40, "maxRetriesPerTask": 2, "maxElapsedMs": 3600000, "maxStepMs": 1200000, "maxCommandMs": 1200000 },
  "retrySession": { "coder": "resume" }
}
```

- `maxCalls`: agent steps in a run (default 60). Exhausting it stops the run.
- `maxElapsedMs`: working time since the run began (default 4 hours). Time the run spends waiting for a person, whether for the plan or for a decision after it stopped, is not counted, so approving a run hours later does not use up its allowance. Exhausting it stops the run.
- `maxStepMs`: the longest time in milliseconds that one agent step may take (default 600000, which is 10 minutes). It is a whole number from 1 to 2147483647. After the plan is approved it applies to coder, tester, reviewer, comment triage and publisher steps; planning steps keep their existing timeout. A step is also never given more than the time left of `maxElapsedMs`; if that runs out first, the run stops as for `maxElapsedMs`. A step that reaches it is first asked to stop with `SIGTERM`, and is killed when its command ends or after 5 seconds, whichever comes first. A project value higher than the one in your user file is listed at the plan gate, as for the other budgets.
- `maxCommandMs`: the longest time in milliseconds that one pinned command may run (default 600000, which is 10 minutes). It is a whole number from 1 to 2147483647. It applies to each run of the setup command, the red check and the verification commands, including the final checks of a run and of a follow-up round. A command that reaches it is killed and counts as timed out. It is read from your configuration each time a run is continued, and neither a plan nor a prompt file can change it. A project value higher than the one in your user file is listed at the plan gate, as for the other budgets.
- `maxRetriesPerTask`: retries after the first attempt (default 3). Exhausting it does not stop the run: it waits for a person (`approve` renews the allowance, `reject` gives up).
- `retrySession`: per role, `fresh` (default) starts a retry with a clean session; `resume` continues the previous session of that step, so the agent remembers what it tried. Fresh is cheaper and avoids compounding a wrong turn; resume is better for long, context-heavy tasks.

### Continuing a run that a budget stopped

Running out of calls or working time ends the run as `failed`, but the work is not lost: the branch, the approved plan and the trace are intact, and the run stopped only because a limit was reached. `software-factory reopen <run>` lets such a run continue. It moves the run to the state of one waiting for a person, with a fresh allowance: calls and working time are counted from the moment you reopen it, the time it sat failed is not counted as work, and the totals the report shows stay as they were. Then `approve <run>` continues it as usual, from its last commit (a plain `approve` saves unfinished work in a snapshot first; see [Where a stopped task's work is](#where-a-stopped-tasks-work-is)). If the limit was simply too low for the project, raise it in your configuration first.

Only a budget stop can be reopened. The factory decides this from the run's recorded stop reason together with a matching stop event in its trace, so a run that you rejected, one stopped because an agent changed the approved plan, and any other failure are refused, with the reason. Reopening does not touch the plan, the acceptance tests or the branch, and it ships nothing: it only makes the run approvable. Each reopening is recorded in the trace (the budget kind, no text). `status` points to `reopen` for a run that a budget stopped.

### Where a stopped task's work is

A stopped task's uncommitted work is either still in the run's worktree or in a snapshot, a patch file:

- A task built in parallel that stops at the retry limit, on the call or time budget, or on an unexpected error has its work saved in a snapshot, and its worktree is restored to the last commit.
- A task built in sequence, and any task that stops for a judgement or a conflict with the design, keeps its work in the worktree.
- A plain `approve <run>` of a stop for [checks that ran out of time](#checks-that-ran-out-of-time) keeps unchanged work in the worktree and runs the checks again; nothing is saved aside.
- Otherwise a plain `approve <run>` starts the task again from its last commit. It first saves what is in the worktree, including your own edits, in a snapshot. If saving fails, or a file that git ignores is staged, the approval is refused and nothing changes. Commit on the run's branch what the run should keep.

Snapshots are in `factory/snapshots/<run>/<task>-<n>.patch` in the repository's common git directory (usually `.git`), readable only by you. They are never pushed, exported or archived. A snapshot holds changed, new and deleted files, with binary contents and executable modes, and the accepted tests. It does not hold files that git ignores, tests the tester wrote that were never accepted, changes to the plan that the factory reverted, or anything outside the worktree.

`status <run>` lists each snapshot with the commit it applies to and two commands:

```sh
less '<file>'                                                  # read it
git -c core.symlinks=true -C '<worktree>' apply --whitespace=nowarn '<file>'   # get it back
```

Approving does not apply a snapshot: the task starts again without it. If the run's branch has moved on and the patch no longer applies, apply it in a clean checkout of the listed commit instead.

If work cannot be saved, nothing is discarded. The stop message and `status <run>` say why, and name the worktree and, when accepted tests were not merged yet, the tester's folder. Fix the cause, then approve.

Once the repository's `factory/snapshots` folder exists, every coder, tester and reviewer step of a task's build, in every run of the repository, is denied reads of it. Planning, comment triage and publishing are not. This also applies to sequential tasks: their steps then run in the harness's sandbox, and saved sessions are not resumed. Commands that need the network or paths outside the worktree may be affected. Where a harness cannot deny reads, the step runs without the denial and the trace records that.

Stashes that the factory makes when it resumes a killed run or rebuilds a follow-up round are not snapshots; find them with `git stash list`.

## Base branch

```json
{
  "roles": {
    "planner": { "harness": "claude", "model": "opus" },
    "coder": { "harness": "codex", "model": "gpt-6.2-sol" },
    "reviewer": { "harness": "claude", "model": "sonnet" }
  },
  "baseBranch": "develop"
}
```

A run starts from the tip of the base branch and its pull request targets it. Without `baseBranch` the factory uses, in order: the remote's default branch, a local `main` or `master`, `init.defaultBranch`, and only then whatever you have checked out. `run --base <branch>` overrides it for one run. Your checkout, index and branch are never touched; each run works in its own git worktree under your data directory (`$XDG_DATA_HOME/software-factory/worktrees`, by default `~/.local/share/software-factory/worktrees`). Worktrees cannot live inside `.git`: Claude Code refuses to let an agent write there.

The tip is the remote's: when the repository has an `origin` remote, `run` fetches the base branch and starts from `origin/<base>`, whatever your local branch holds. Pull requests are merged on GitHub, so a local `main` that you have not pulled is often behind, and a run started from it would miss what was merged since and conflict with it. Your local branch is not changed. If it has commits that are not on `origin`, they are not in the run or its pull request, and `run` says how many it left out. With no `origin` remote the run starts from the local branch. If `origin` cannot be reached (the fetch fails or takes longer than 30 seconds, and it never asks for a password) or has no such branch yet, the run starts from the local branch, says so, and the base may be behind. The commit a run started from, and whether it came from `origin`, is recorded in its trace as a `run.base` event.

## Prompts

Each agent's instructions are assembled from four layers, in order:

1. **Core**: produced by the factory. It states that content read during work is data, that the factory enforces limits outside the conversation, and everything the factory itself parses (the plan format, the scenario claim syntax, the reviewer's JSON verdict). It cannot be replaced, removed or reordered by any file.
2. **Role**: the built-in guidance for the role, which you can append to or, if you allow it, replace.
3. **Additions**: your user files, then your project files.
4. **Run input**: the plan, the task, and feedback for this step.

Print exactly what a role is given, with the source of each layer:

```text
software-factory prompts show coder
software-factory prompts show reviewer.review --harness codex
```

### Where files go

| Location | Directory |
|---|---|
| Built in | shipped with the factory |
| User | `~/.software-factory/prompts` (`$SOFTWARE_FACTORY_HOME/prompts` when set) |
| Project | `.software-factory/prompts` (set with `risk.promptDir`) |

A file is named after the prompt it adds to: `planner.openspec.md`, `planner.builtin.md`, `coder.md`, `tester.verify.md`, `reviewer.review.md`, `reviewer.reconsider.md`, `reviewer.triage.md`, `publisher.md`. A project that still has `reviewer.verify.md` keeps it working as `tester.verify.md`, unless a file under the new name exists. Add `.claude` or `.codex` before `.md` for a variant that applies only when the role runs on that harness (`coder.codex.md`); with no variant, the plain file applies. A file with any other name is rejected, so a typo is not silently ignored.

Files are markdown. By default they are appended to the built-in role guidance, user files first and project files last, so the project has the last word. Changes to project prompt files raise the computed risk to at least high.

### Tests a plan makes obsolete

A plan can remove or change behavior that older tests still check. Those tests would pass until the task is built and then fail, and the coder is not allowed to edit them, so the factory gives them an owner: the tester. The plan keeps the requirements its change removes, and the tester, coder and reviewer are shown them as "REQUIREMENTS THIS PLAN REMOVES". While verifying, the tester updates or deletes the tests the plan supersedes (and drops the `scenario:` claims of the scenarios the plan removes or replaces), keeps the claims of earlier work, and does not weaken tests for behavior the plan keeps. The reviewer checks the resulting diff.

If one is missed, the coder does not edit it. It adds a line `SUPERSEDED: <path>` to its reply, and the factory asks the tester, once per attempt, to decide. If the tester updates or deletes the test, that decision becomes a protected acceptance test; if it leaves the test alone, the coder has to make it pass. A coder that edits or deletes an existing test itself has the change undone and the attempt fails with these instructions. New test files are always allowed.

### Replacing a role prompt

Replacement is off by default. To allow it:

```json
{
  "roles": {
    "planner": { "harness": "claude", "model": "opus" },
    "coder": { "harness": "codex", "model": "gpt-6.2-sol" },
    "reviewer": { "harness": "claude", "model": "sonnet" }
  },
  "prompts": { "allowReplace": true }
}
```

and start the file with:

```text
---
mode: replace
---
```

A replaced role layer is named at the plan gate and recorded in the trace. A replacement `coder.md` must use `{{verification_commands}}`.

### Variables

Write `{{name}}` in a prompt file. Available: `role`, `harness`, `model`, `base_branch`, `verification_commands`. An unknown variable is rejected at startup, naming the file.

### What prompt files cannot do

The only thing a file may declare about itself is `mode`. Tool allow-lists, sandbox modes, verification commands and budgets are not prompt settings; text in a prompt that looks like one is just text, and the harness restrictions are applied by the factory regardless. A file called `core.md`, or any front matter key other than `mode`, stops the run before it starts.

### Staying within the task

The core layer, which no file can remove, keeps the agents to the approved task. The planner ends a task with "Not in this task: ..." when the requirements invite over-building. The coder adds no file, module or mechanism the plan does not name, and leaves unrelated files out. The reviewer rejects only for a missing behavior or scenario, a defect or security problem in the changed code, or an addition the plan does not name, and names the task line, scenario or file behind each rejection. Anything else it notices, such as extra hardening, reaches you as a concern and does not stop the task.

### Destructive changes

When a change deletes or overwrites anything that may hold someone's work or data, such as files, branches, worktrees or stored records, the core layer tells the planner to settle it in the plan: exactly what may be removed or replaced, identified by location and owner rather than by name alone, how to recover it or that you cannot, and scenarios for what is left alone and for refusing when identification is uncertain. If the planner cannot tell, it asks you (interactive) or takes the narrowest certain set and records that as an assumption (headless). Edits to the project's own tracked source are not covered. The factory does not check that a plan follows this, so look for it when you approve one.

## Traces and redaction

```json
{
  "roles": {
    "planner": { "harness": "claude", "model": "opus" },
    "coder": { "harness": "codex", "model": "gpt-6.2-sol" },
    "reviewer": { "harness": "claude", "model": "sonnet" }
  },
  "trace": { "redactPatterns": ["ACME-[0-9]{6}"], "redactEnv": ["INTERNAL_HOST"] }
}
```

Each run keeps a content-light event log, evidence files for failing gates and the plan's history under `.git/factory/runs/<run>/` (where only the factory writes). It stays on your machine; the factory makes no network calls of its own. `export` and `archive` write a redacted copy; sessions are included only with `--include-sessions`.

Redaction removes recognisable secrets (private keys, AWS, GitHub and Slack tokens, `sk-` keys, JWTs, bearer tokens), values of `name = value` pairs whose name looks secret, the values of environment variables with secret-looking names or named in `redactEnv`, and anything matching `redactPatterns` (regular expressions). It is best effort: skim a bundle before you share it.

The text kept from a coder's last step is in its evidence file only, never in the event log or `run.json`. Terminal control sequences are stripped from it and the same redaction applied before it is written.

## Suggestions

Run `software-factory report --suggest` to see tuning suggestions after the aggregate report. The option covers all runs in the repository. Each suggestion shows the numbers and run IDs behind it. The command uses trace metadata and prints advice for you to review and apply by hand.

| Rule | When it appears | How to act on it |
|---|---|---|
| Low first-pass rate | A role step passes on the first attempt in fewer than 50% of at least 5 units of work, using the same units as the aggregate report. | Use the per-binding rates to compare observed models and harnesses. Try a different role binding or add project context to the named prompt file. |
| Recurring gate failure | The same gate fails in at least 3 distinct runs. | Review those failures and add guidance for the responsible step in its prompt file. |
| Prompt change effect | The first-pass rate rises or drops by at least 20 percentage points across a role or additions layer change, with at least 3 units on each side. | Use the reported date to find the edit and review which guidance to keep or revise. |
| Cheaper model hint | A role step passes on the first attempt in at least 80% of at least 5 units and accounts for at least 50% of reported cost. Calls without cost are excluded and counted. | Treat this as a low-confidence hint. Try a cheaper model and compare its first-pass rate and reported cost on later runs. |

Binding snippets show the settings observed in the run history. To try a change, edit the matching entry under `roles` in `.software-factory/config.json`. Suggested prompt paths use `.software-factory/prompts/`. If you set `risk.promptDir`, look for the named file in that directory.

The section reports “not enough run history yet” until there are at least 3 runs or 5 units of work for one role step. When a rule can be evaluated and none trigger, it reports “no suggestions”.

## Environment

Agents and verification commands run with an allow-list environment: the basics (`PATH`, `HOME`, locale, temp dirs, proxy and CA settings) and only the credentials of the harness being run. Your other secrets (cloud keys, `GITHUB_TOKEN`, and so on) are not passed. Opening the pull request uses your own `gh` login, outside the agents.
