# Control plane

Start the dashboard from inside the git repository whose runs you want to see.

```sh
software-factory serve
```

The server listens only on `127.0.0.1`, using port `7420` by default. Use `software-factory serve --port 0` to let the operating system pick a free port, or pass a specific port with `--port`. Press Ctrl+C in the terminal to stop the server.

Open the full address printed in the terminal, including the `#token=…` fragment. The dashboard reads the token from that fragment and sends it in the `Authorization: Bearer <token>` header on API requests. The token grants access to the repository's run data, so keep the address private. Each start generates a fresh token. Use the newly printed address after restarting.

## What the dashboard shows

The dashboard groups runs into seven board columns in lifecycle order: **Planning**, **Plan approval**, **Building**, **Needs you**, **Shipping**, **Done**, and **Failed**. Each column shows its run count, and its most recently updated cards appear first.

Each card shows the run ID, the request as its title (or the run ID if the request is empty), task progress as a bar and percentage, calls used, and how long ago the run was updated. It also shows the reason when available and links to the pull request if its URL uses HTTP or HTTPS. Cards in **Needs you** show the CLI decision commands with a copy button for each.

Use **Filter by keyword** to match the run ID, request, state, or reason, ignoring case. The column counts reflect the filtered cards. The summary strip shows the total number of runs, how many are waiting for a person, the overall first-pass rate, and the total reported cost. It gets these figures from `/api/runs` and `/api/report` and shows `n/a` when a figure has no data.

Click a card or focus it and press Enter or Space to open its detail panel. The panel shows the full request, the reason when there is one, decision commands for waiting runs, the work items with their progress, and the events of the current work item or stage. The sidebar shows the run state, change name, branch and base branch, planner, creation and update times, calls used, reported cost, and any HTTP or HTTPS pull request link. Press Esc, use the close button, or click outside the panel to close it.

Each work item shows its ID, description, status and number of attempts. A description longer than two lines is cut, and **Show more** and **Show less** expand and collapse it. The status is one of **Pending** (grey), **In progress** (orange), **Needs you** (yellow, on a tinted background), **Done** (green), **Failed** (red) or **Abandoned** (red).

The events are listed newest first. While a work item is current, only that item's events are shown, from all its attempts. Between items, only the present stage's events are shown. A **Done** run has no Events section. For the full timeline of a run, use `software-factory report <run>`.

The board and the open detail panel refresh every three seconds. The filter and the panel's scroll position are preserved.

## Approve or reject a run

Use the **Approve** or **Reject** button on a **Needs you** card or in its detail panel. The dialog requires **Your name**, which is prefilled with the operating-system username of the person running the server. For **Reject**, you can also enter a **Reason**. Confirm to submit the decision or cancel to leave the run waiting. The board refreshes after a successful decision. If the server refuses the decision, the dialog shows its message.

Answer a plan approval in a terminal in the repository with `software-factory resume <run>`. A **Plan approval** card offers that command when the run has no active driver.

For ship approval, run `software-factory approve <run>` to open the ship approval prompt in the terminal, or `software-factory reject <run>` to abandon the run. **Needs you** cards offer both CLI commands. Runs with an active driver show **Running…**. The decision buttons are available when a run is waiting for a person outside ship approval and has no active driver.

Approving from the dashboard continues the run in the background using `software-factory resume <run> --no-prompt`. The process writes its output to `dashboard-resume.log` in the run's directory. If it reaches an approval gate, it pauses and prints the terminal command for that gate. Stopping the server, including with Ctrl+C, stops the processes it started and their process groups. Continue an interrupted run with `software-factory resume <run>`.
