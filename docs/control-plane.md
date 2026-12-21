# Control plane

Start the dashboard from inside the git repository whose runs you want to see.

```sh
software-factory serve
```

The server listens only on `127.0.0.1`, using port `7420` by default. Use `software-factory serve --port 0` to let the operating system pick a free port, or pass a specific port with `--port`. Press Ctrl+C in the terminal to stop the server.

Open the full address printed in the terminal, including the `#token=…` fragment. The dashboard reads the token from that fragment and sends it in the `Authorization: Bearer <token>` header on API requests. The token grants access to the repository's run data, so keep the address private. Each start generates a fresh token. Use the newly printed address after restarting.

## What the dashboard shows

The dashboard refreshes the repository's run list every three seconds. Each entry shows the request, state, task progress, calls used, and any recorded reason or pull request link. Select a run to see its tasks, attempt counts, trace events, and reported cost. The read-only `/api/report` endpoint provides aggregate figures for first-pass rates by role, failures by gate, and cost, matching `software-factory report --all`.

## Decisions stay in the CLI

The dashboard is read-only. It displays persisted run state and trace metadata. To act on a run that's waiting for a person, copy the displayed `software-factory approve <run>` or `software-factory reject <run>` command and run it in a terminal in the repository. Start and resume runs with `software-factory run` and `software-factory resume`.
