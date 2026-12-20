# Configuration

The factory reads one JSON file from the repository it works on: `.factory/config.json`. Use `--config <file>` for another path. `software-factory init` writes a starter file and never overwrites an existing one.

The file is read from your checkout, never from a run's branch, so a run cannot change the rules it is running under. Because a merged pull request could change the rules for *future* runs, the factory treats any change to `.factory/config*` and to the prompt directory as high risk.

Every example below is checked against the configuration schema by the test suite.

## Minimum

Two things have no default and must be set: the three role bindings and the approval policy.

```json
{
  "roles": {
    "planner": { "harness": "claude", "model": "opus" },
    "coder": { "harness": "codex", "model": "gpt-6.2-sol" },
    "reviewer": { "harness": "claude", "model": "sonnet" }
  },
  "policy": { "low": "auto", "medium": "human", "high": "human_plus_reviewer" }
}
```

## Role binding

Each of `planner`, `coder` and `reviewer` is bound to a harness (`claude` or `codex`) and a model. The model is passed to the harness CLI as given. Any role can use either harness.

Use model IDs from the harnesses' own documentation, and check a binding works with a tiny call before a long run (`run --probe` does this for every binding). On a ChatGPT-account Codex login, for example, `gpt-6.2-sol` works and the bare name `sol` does not. Claude Code accepts the aliases `opus`, `sonnet` and `haiku`.

The approver is not a role you bind: approval is made by policy and people (below), never by a model.

## Approval policy

`policy` maps the *effective risk* of a change to what the factory does before it opens the pull request:

| Action | Meaning |
|---|---|
| `auto` | Open the pull request without asking. |
| `human` | One named person must approve. |
| `human_plus_reviewer` | Two different named people must approve. |

All three levels must be mapped; a missing level is a configuration error. This table applies at the end of a run. **The plan is always approved by a named person, whatever the table says.** Even `"low": "auto", "medium": "auto", "high": "auto"` still stops at the plan.

Effective risk is the higher of the risk the planner declared in `design.md` and the risk the factory computes from facts. A planner cannot lower the computed value. Nothing is ever merged by the factory: the last step is an opened pull request.

```json
{
  "roles": {
    "planner": { "harness": "claude", "model": "opus" },
    "coder": { "harness": "codex", "model": "gpt-6.2-sol" },
    "reviewer": { "harness": "claude", "model": "sonnet" }
  },
  "policy": { "low": "human", "medium": "human", "high": "human_plus_reviewer" }
}
```

### Computed risk

```json
{
  "roles": {
    "planner": { "harness": "claude", "model": "opus" },
    "coder": { "harness": "claude", "model": "sonnet" },
    "reviewer": { "harness": "claude", "model": "sonnet" }
  },
  "policy": { "low": "auto", "medium": "human", "high": "human_plus_reviewer" },
  "risk": {
    "sensitivePaths": ["**/auth/**", "**/payments/**", "db/migrations/**", ".github/workflows/**", ".factory/config*"],
    "promptDir": ".factory/prompts",
    "mediumDiffLines": 300,
    "highDiffLines": 1000,
    "mediumRetries": 2,
    "highRetries": 6,
    "mediumConcerns": 4
  }
}
```

Risk rises when: a changed path matches `sensitivePaths` (high; the defaults cover auth, security, secrets, migrations, CI, Dockerfiles, Terraform and the factory's own config), a file under `promptDir` changed (high), a dependency file changed (medium), the reviewer raised `mediumConcerns` or more concerns while approving, across the run (medium; default 4, because reviewers list a few nitpicks on nearly every task), or the diff or the number of retries crosses a threshold. Each reason is shown to the person who is asked. Setting `sensitivePaths` replaces the default list, so copy any defaults you still want.

## Budgets and retries

```json
{
  "roles": {
    "planner": { "harness": "claude", "model": "opus" },
    "coder": { "harness": "codex", "model": "gpt-6.2-sol" },
    "reviewer": { "harness": "claude", "model": "sonnet" }
  },
  "policy": { "low": "auto", "medium": "human", "high": "human_plus_reviewer" },
  "budgets": { "maxCalls": 40, "maxRetriesPerTask": 2, "maxElapsedMs": 3600000 },
  "retrySession": { "coder": "resume" }
}
```

- `maxCalls`: agent steps in a run (default 60). Exhausting it stops the run.
- `maxElapsedMs`: wall-clock time since the run began (default 2 hours). Exhausting it stops the run.
- `maxRetriesPerTask`: retries after the first attempt (default 3). Exhausting it does not stop the run: it waits for a person (`approve` renews the allowance, `reject` gives up).
- `retrySession`: per role, `fresh` (default) starts a retry with a clean session; `resume` continues the previous session of that step, so the agent remembers what it tried. Fresh is cheaper and avoids compounding a wrong turn; resume is better for long, context-heavy tasks.

## Base branch

```json
{
  "roles": {
    "planner": { "harness": "claude", "model": "opus" },
    "coder": { "harness": "codex", "model": "gpt-6.2-sol" },
    "reviewer": { "harness": "claude", "model": "sonnet" }
  },
  "policy": { "low": "auto", "medium": "human", "high": "human_plus_reviewer" },
  "baseBranch": "develop"
}
```

A run starts from the tip of the base branch and its pull request targets it. Without `baseBranch` the factory uses, in order: the remote's default branch, a local `main` or `master`, `init.defaultBranch`, and only then whatever you have checked out. `run --base <branch>` overrides it for one run. Your checkout, index and branch are never touched; each run works in its own git worktree under your data directory (`$XDG_DATA_HOME/software-factory/worktrees`, by default `~/.local/share/software-factory/worktrees`). Worktrees cannot live inside `.git`: Claude Code refuses to let an agent write there.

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
| User | `$XDG_CONFIG_HOME/software-factory/prompts` (default `~/.config/software-factory/prompts`) |
| Project | `.factory/prompts` (set with `risk.promptDir`) |

A file is named after the prompt it adds to: `planner.openspec.md`, `planner.builtin.md`, `coder.md`, `reviewer.verify.md`, `reviewer.review.md`. Add `.claude` or `.codex` before `.md` for a variant that applies only when the role runs on that harness (`coder.codex.md`); with no variant, the plain file applies. A file with any other name is rejected, so a typo is not silently ignored.

Files are markdown. By default they are appended to the built-in role guidance, user files first and project files last, so the project has the last word. The project directory is high risk: a pull request that changes it shows the diff to the person approving.

### Replacing a role prompt

Replacement is off by default. To allow it:

```json
{
  "roles": {
    "planner": { "harness": "claude", "model": "opus" },
    "coder": { "harness": "codex", "model": "gpt-6.2-sol" },
    "reviewer": { "harness": "claude", "model": "sonnet" }
  },
  "policy": { "low": "auto", "medium": "human", "high": "human_plus_reviewer" },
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

The only thing a file may declare about itself is `mode`. Tool allow-lists, sandbox modes, verification commands, approval policy and budgets are not prompt settings; text in a prompt that looks like one is just text, and the harness restrictions are applied by the factory regardless. A file called `core.md`, or any front matter key other than `mode`, stops the run before it starts.

## Traces and redaction

```json
{
  "roles": {
    "planner": { "harness": "claude", "model": "opus" },
    "coder": { "harness": "codex", "model": "gpt-6.2-sol" },
    "reviewer": { "harness": "claude", "model": "sonnet" }
  },
  "policy": { "low": "auto", "medium": "human", "high": "human_plus_reviewer" },
  "trace": { "redactPatterns": ["ACME-[0-9]{6}"], "redactEnv": ["INTERNAL_HOST"] }
}
```

Each run keeps a content-light event log, evidence files for failing gates and the plan's history under `.git/factory/runs/<run>/` (where only the factory writes). It stays on your machine; the factory makes no network calls of its own. `export` and `archive` write a redacted copy; sessions are included only with `--include-sessions`.

Redaction removes recognisable secrets (private keys, AWS, GitHub and Slack tokens, `sk-` keys, JWTs, bearer tokens), values of `name = value` pairs whose name looks secret, the values of environment variables with secret-looking names or named in `redactEnv`, and anything matching `redactPatterns` (regular expressions). It is best effort: skim a bundle before you share it.

## Environment

Agents and verification commands run with an allow-list environment: the basics (`PATH`, `HOME`, locale, temp dirs, proxy and CA settings) and only the credentials of the harness being run. Your other secrets (cloud keys, `GITHUB_TOKEN`, and so on) are not passed. Opening the pull request uses your own `gh` login, outside the agents.
