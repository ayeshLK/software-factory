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

Click a card or focus it and press Enter or Space to open its detail panel. The panel shows the full request and reason, decision commands for waiting runs, task statuses and attempt counts, and trace events in order. The sidebar shows the run state, change name, branch and base branch, planner, creation and update times, calls used, reported cost, and any HTTP or HTTPS pull request link. Press Esc, use the close button, or click outside the panel to close it.

The board and the open detail panel refresh every three seconds. The filter and the panel's scroll position are preserved.

## Decisions stay in the CLI

The dashboard is read-only. It displays persisted run state and trace metadata. To act on a run that's waiting for a person, copy the displayed `software-factory approve <run>` or `software-factory reject <run>` command and run it in a terminal in the repository. Start and resume runs with `software-factory run` and `software-factory resume`.
