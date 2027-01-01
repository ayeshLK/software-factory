# Pull request follow-up

When the factory opens a pull request, the run becomes `done` and is enrolled for follow-up by default. Start the watcher explicitly from any directory. One foreground watcher per user checks enrolled runs across repositories using each repository's configuration.

```sh
software-factory watch
software-factory watch --once  # Check each enrolled run once and exit.
```

The watcher works on one run at a time. Press Ctrl-C to stop it. Starting it again continues an interrupted round and picks up comments received while it was stopped. The watcher removes runs from the watch list when their pull requests are merged or closed.

## What a round does

The watcher checks GitHub for unhandled review comments, review summaries, conversation comments, and conflicts with the base branch. It skips resolved threads, the factory's own replies, and [comments that may hide text](#comments-that-may-hide-text). It waits until the newest eligible unhandled comment has settled before taking up comments. A check with no eligible work uses no agent calls.

A round reuses the run's worktree, branch, approved plan, and pinned verification commands, with a fresh call and time budget. It brings in commits others pushed to the pull request and pauses for a person if the remote branch was rewritten or the new commits change the approved plan. If GitHub reports conflicts with the base, the factory merges the base into the run's branch, with the coder resolving source conflicts and the reviewer resolving test conflicts. Conflicts in the approved plan are left for a person.

A read-only reviewer filters cleaned comments into fixes, declines, requests for a person, and comments requiring no action. The coder, the tester and the reviewer receive only short restatements of accepted requests. The tester writes failing tests first for behavior changes and handles requests to edit existing tests. The factory runs the pinned checks, requires a passing review for changes, and records the round's risk before pushing to the same branch. It uses fixed text to reply to comments it fixes, declines, or leaves for a person.

The run returns to `done` when the round ends. The factory never force-pushes, merges the pull request, or closes it.

## Comments that may hide text

Before an agent sees a comment, the factory removes invisible characters and closed HTML comments. A `<!--` that is still there has no closing `-->`. In an ordinary sentence it is kept as typed. The factory skips the whole comment, so that no agent sees any of it, when the `<!--` may hide text:

- only spaces, tabs, or quote, list, task-box or footnote markers come before it on its line;
- a closed HTML comment ended earlier on its line; or
- its line, or an earlier one, starts with an HTML tag. A link such as `<https://example.com>` at the start of a line counts too.

Once a skipped comment is older than `settleMinutes`, the watcher prints one warning with its author and link, and `status` lists the link as a suspicious comment. Neither shows the comment's text, and the factory does not reply to it. Comments from people whose comments are not accepted are not reported.

To see the hidden text, open the link on GitHub and choose **Edit** in the comment's `...` menu, which shows the raw Markdown. Close the editor without saving. Without permission to edit, read the `body` of the comment from GitHub's REST API. If the request is genuine, post it again as a new comment without the unclosed `<!--`.

## When a round needs you

The watcher runs without prompting, and it pushes a round once the final checks pass, whatever the risk; the person who merges the pull request is the gate. The risk is recorded in the trace. A round pauses when it hits the round limit, exhausts its call, time, or retry budget, or fails final checks. From the run's repository, use `status` to see the reason for the pause, the round count, whether the run is watched, and links to comments left for a person or flagged as suspicious.

The output of failed final checks is kept, and the stop reason names the file. It is in `.git/factory/runs/<run>/evidence/` in the repository.

```sh
software-factory status <run>
software-factory approve <run>
software-factory reject <run>
```

Use `approve` to continue a waiting round with a fresh budget. Approval at the round limit renews the allowance. Address any blocker reported by `status` before continuing. Use `reject` to end a waiting round and stop watching that run. It returns to `done`, and the command names the Git reference that preserves any unpushed commits.

## Settings

Set `followUp` in `~/.software-factory/config.json` or the repository's `.software-factory/config.json`. Project values override user values, and the plan gate lists project settings that loosen your user settings. [Configuration reference](configuration.md#pull-request-follow-up)

| Setting | Default | Effect |
|---|---|---|
| `enabled` | `true` | Set to `false` to disable follow-up, including for enrolled runs. |
| `pollMinutes` | `5` | Minutes between checks. |
| `settleMinutes` | `10` | Minutes to wait after the newest eligible unhandled comment. |
| `maxRounds` | `3` | Rounds allowed on one pull request before another human approval. |
| `comments` | `trusted` | Accepts only people with write access and GitHub App bots. Set to `everyone` to accept anyone who can comment. |

## Risk from pull request comments

By default only people with write access and GitHub App bots are considered; comments from others are ignored without a reply. With `everyone`, anyone who can comment can cause agent calls. The factory removes closed HTML comments and invisible characters, skips comments that may hide text, limits the text sent to the filter, and restricts later agents to restated requests. The filter is still a model, so an untrusted comment can influence code that runs during verification before final review. The factory provides no sandbox of its own for agents or verification commands. The default, `trusted`, reduces exposure by limiting eligible commenters. Those accounts can still post harmful content. [Security policy](../SECURITY.md)
