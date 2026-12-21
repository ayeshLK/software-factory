## Why

The factory was designed as "CLI first, control-plane mode second, on the same engine" (foundation design D2, D6 and its open question on a UI/control-plane mode). Today the only way to see what runs exist, which ones wait for a person and what they cost is to run `status` and `report` one command at a time in each repository. An initial control plane gives a live, local view of every run in a repository from a browser, built on the persisted run state and trace the engine already writes, without changing how runs are driven or approved.

## What Changes

- New command `software-factory serve [--port <n>]` that starts a local control-plane server for the repository and prints its address. It runs until interrupted.
- The server listens on the loopback interface only and serves:
  - a read-only JSON API: the list of runs with their summaries, one run's state and tasks, one run's trace events, and the aggregate report across runs;
  - a single self-contained dashboard page that polls the API and shows runs, their states, task progress, cost and which runs wait for a person (with the CLI command that resolves them).
- Every API request must carry a random access token generated when the server starts; the page receives it in the URL fragment printed by `serve`, so it never reaches server logs or other processes through a query string.
- Requests whose `Host` header is not the loopback address the server bound (DNS rebinding) are refused, no CORS headers are sent, and every method other than `GET`/`HEAD` is refused. **This first version cannot approve, reject, resume or start runs**: those stay CLI commands.
- The API exposes metadata only: run state and trace events as the factory already records them. It never serves evidence files, plans, diffs, worktree files, session transcripts or configuration.
- **BREAKING (spec)**: the `run-trace` requirement "No network use of its own" is narrowed to "no outbound network use": the factory still makes no network calls, and the only network code it contains is this loopback listener, kept in `src/platform`.

## Capabilities

### New Capabilities
- `control-plane`: the local, read-only control-plane server and dashboard (`serve`), its API, access token and request restrictions.

### Modified Capabilities
- `run-trace`: "No network use of its own" now allows exactly one inbound listener, the loopback control-plane server, and still forbids any outbound network call.

## Impact

- New code: `src/control-plane/` (API handlers, dashboard page as a bundled string), `src/platform/http.ts` (the only module that imports `node:http`), a `serve` entry in `src/cli.ts`.
- Lint and the "local by default" source test are updated so `node:http` is allowed in `src/platform/http.ts` only; `fetch`, outbound modules and new dependencies stay forbidden. `package.json` dependencies stay `zod` only.
- Docs: README command table and a new `docs/control-plane.md`.
- No change to run state, the trace format, approval policy or the orchestrator. Approvals remain CLI-only.
