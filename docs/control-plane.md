# Control plane

Start the dashboard from inside the git repository whose runs you want to see.

```sh
software-factory serve
```

The server listens only on `127.0.0.1`, using port `7420` by default. Use `software-factory serve --port 0` to let the operating system pick a free port, or pass a specific port with `--port`. Press Ctrl+C in the terminal to stop the server.

Open the full address printed in the terminal, including the `#token=…` fragment. The dashboard reads the token from that fragment and sends it in the `Authorization: Bearer <token>` header on API requests. The token grants access to the repository's run data, so keep the address private. Each start generates a fresh token. Use the newly printed address after restarting.

## What the dashboard shows

The dashboard groups runs into seven board columns in lifecycle order: **Planning**, **Plan approval**, **Building**, **Needs you**, **Shipping**, **Done**, and **Failed**. Each column shows its run count. Its most recently updated cards appear first, and finished runs come after all others.

Each card shows the run ID, the run's title (or the request if the run has no title, or the run ID if both are empty), task progress as a bar and percentage, calls used, and how long ago the run was updated. It also shows the reason when available and links to the pull request if its URL uses HTTP or HTTPS. Cards in **Needs you** show the CLI decision commands with a copy button for each. A finished run stays in the **Done** or **Failed** column and is still counted there; its card is grey and labelled `Finished`.

Use **Filter by keyword** to match the run ID, title, request, state, column name (such as `Needs you`), or reason, ignoring case. The column counts reflect the filtered cards. While a filter is set, the status line shows how many runs are shown out of all runs. When the filter matches no run, a **Clear filter** button appears beside the filter. The summary strip shows the total number of runs, the overall first-pass rate, and the total reported cost. It gets these figures from `/api/runs` and `/api/report` and shows `n/a` when a figure has no data.

Beside the strip, the **Plan approval**, **Needs you**, and **Failed** buttons count all runs in those states, including driven and finished runs, whatever the filter says. They show `n/a` until a run list has loaded. Each button scrolls the board to its column and focuses the column heading. If the filter hides every run of that column, the column says how many are hidden and offers a **Clear filter** button.

Click a card or focus it and press Enter or Space to open its detail panel. The panel's heading is the same title as the card's. The panel shows the full request, the reason when there is one, the coder's last step when the stop kept one, decision commands for waiting runs, the work items with their progress (or `No tasks yet`), and the events of the current work item or stage. The sidebar shows the run state, change name, branch and base branch, planner, creation and update times, calls used, reported cost, and any HTTP or HTTPS pull request link. Press Esc, use the close button, or click outside the panel to close it.

When the run is waiting on a stop that kept the coder's last step, a **Coder's last step** section follows the reason. It shows a label saying whose words they are, then the reply or the step's error as plain text, and a note when the text was cut to its first 1,500 characters. The section goes away when the run leaves that stop. `GET /api/runs/<run>` carries the same as `coderReport` (`label`, `text` and `cut`). The evidence file holds the full text, cleaned and redacted. The dashboard serves only the cut text, in the run detail, and no other evidence: it does not serve the file itself, and the run list and the cards omit the text. See [configuration](configuration.md) for when the text is kept.

Each work item shows its ID, description, status and number of attempts. A description longer than two lines is cut, and **Show more** and **Show less** expand and collapse it. The status is one of **Pending** (grey), **In progress** (orange), **Needs you** (yellow, on a tinted background), **Done** (green), **Failed** (red) or **Abandoned** (red).

The events are listed newest first. While a work item is current, only that item's events are shown, from all its attempts. Between items, only the present stage's events are shown. A **Done** run has no Events section. For the full timeline of a run, use `software-factory report <run>`.

The board and the open detail panel refresh every three seconds. The filter and the panel's scroll position are preserved.

## Approve or reject a run

Use the **Approve** or **Reject** button on a **Needs you** card or in its detail panel. The dialog requires **Your name**, which is prefilled with the operating-system username of the person running the server. For **Reject**, you can also enter a **Reason**. Confirm to submit the decision or cancel to leave the run waiting. The board refreshes after a successful decision. If the server refuses the decision, the dialog shows its message.

Answer a plan approval in a terminal in the repository with `software-factory resume <run>`. A **Plan approval** card and its detail panel offer that command when the run has no active driver. When the run has one, the panel says to answer in the terminal that runs it. The dashboard does not approve plans.

For ship approval, run `software-factory approve <run>` to open the ship approval prompt in the terminal, or `software-factory reject <run>` to abandon the run. **Needs you** cards offer both CLI commands, and the detail panel of a run waiting for ship approval says that it is decided with them, whether or not the run has an active driver. Runs with an active driver show **Running…**. The decision buttons are available when a run is waiting for a person outside ship approval and has no active driver.

Approving from the dashboard continues the run in the background using `software-factory resume <run> --no-prompt`. The process writes its output to `dashboard-resume.log` in the run's directory. What the coder said at a stop is not copied into that log; read it in the run's panel or with `status <run>`. If it reaches an approval gate, it pauses and prints the terminal command for that gate. Stopping the server, including with Ctrl+C, stops the processes it started and their process groups. Continue an interrupted run with `software-factory resume <run>`.

## Finish a run

Every run has its own git worktree and branch, which stay on disk after the run ends. When you no longer need them, finish the run. Only a `done` or `failed` run can be finished, and a finished run cannot be continued: `reopen` and follow-up rounds refuse it.

On the dashboard, cards in **Done** and **Failed** have a **Finish** button unless the run is already finished or is being driven. The dialog asks for **Your name** and, if the run's plan has not been archived, shows the `software-factory archive-plan <run>` command. That command still works after finishing.

In a terminal, run:

```sh
software-factory finish <run>
```

It lists what it will remove and the approximate space it will free, then asks for confirmation. `--yes` skips the question and is required without a terminal.

### What is removed and what is kept

Finishing removes the run's worktree and local branch, and the worktree and local branch that `archive-plan` created for it. Files that git ignores in those worktrees, such as `node_modules` or a local `.env`, are deleted with them.

It also deletes the run's snapshots (the saved patches of uncommitted work), and the tester's folder if a failed save left one. This holds for done and failed runs alike, and for a failed run it may be the only copy of the unfinished work: apply or copy what you want to keep before finishing. The terminal lists these before it asks you to confirm; the dashboard's dialog does not mention them. Snapshots of other runs are kept, and the snapshots folder is removed once it is empty.

It keeps remote branches, git stashes, other worktrees and branches, and the run's history: `status`, `report` and `export` still work. Before deleting a branch, the factory saves its last commit in a ref under `refs/factory/finished/`.

Finishing is refused, with nothing changed, while the run is in progress or being driven, while its pull request is open or cannot be read, or when a worktree or branch is not where the factory left it. It is also refused when a worktree has uncommitted or untracked files. To delete those changes, use `software-factory finish <run> --discard` in a terminal; the dashboard cannot discard them. Discarded changes cannot be restored.

### Restore a branch

`software-factory status <run>` shows the saved ref of each removed branch. Create the branch again from it:

```sh
git branch <name> <ref>
```

For example, `git branch factory/<run> refs/factory/finished/<run>`.
