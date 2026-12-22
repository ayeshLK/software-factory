# Design

## Context

The control plane (`src/control-plane/`) is a loopback-only server with a per-start bearer token, a Host check and GET/HEAD only. Its design (archived `add-control-plane`, C1–C7) left browser decisions to a later change because they need the approver's identity, CSRF protection and a process to drive the run. This is that change, limited to runs in `awaiting_human`.

Today:
- `approve <run>` runs `approveAndContinue` (`src/orchestrator/drive.ts`). It checks the state, refuses a blocked run whose branch is unchanged (`unchangedSinceBlocked`), stashes leftover worktree changes, resets unfinished tasks, calls `store.resolveHuman`, and then `drive()`s the run in the foreground. It records no decision event.
- `reject <run>` calls `rejectRun`, which only changes state and records no event.
- Plan and ship approvals are `CliChannel` prompts inside the driving process. A closed input counts as "no". While a ship approval is waiting, the run is persisted as `awaiting_human` with `resumeTo: "shipping"`, so it shows in Needs you. No other path uses `resumeTo: "shipping"`.
- Nothing stops two processes driving one run.
- `runCommand` in `src/platform` spawns in its own process group but buffers output and waits for exit. It isn't suitable for a long-running background child.

## Goals / Non-Goals

**Goals:** Approve and Reject buttons for Needs-you runs that have exactly the CLI's effect. The dashboard is a new interface to the engine, not a new engine. Every decision is recorded with a name. There's no way for two drivers to run at once, and no way for a background process to decide a gate by itself.

**Non-Goals:** plan or ship approval from the browser, second reviewers, starting or resuming runs from the dashboard, streaming the background process's log to the page, and any new `serve` flag.

## Decisions

### D1. Split approve into a decision step and driving
`approveAndContinue` becomes `approveRun(deps, runId, decider)`, which holds the checks, stash, task reset, decision event and `resolveHuman`, followed by `drive()`. The CLI `approve` calls both under the driver lock. The dashboard calls `approveRun` under the lock, releases it, then starts `software-factory resume <run> --no-prompt`. That way both paths run the same checks and the same state change, which is "the same process, the UI is just the interface". `resume` after `approveRun` is safe: the run is no longer `awaiting_human`, and `resumeInWorkspace` finds nothing more to stash.
Alternative: the dashboard spawns `approve <run>`. Rejected: check failures (for example "blocked and unchanged") would only show up in a log file, not as an HTTP 409 in the dialog, and the name and channel would need extra CLI options.

### D2. Background process through `src/platform`
A new `startBackground(command, args, { cwd, env, logFile })` in `src/platform/index.ts`:
- spawns detached in its own process group, with stdin ignored and stdout/stderr appended to `logFile`
- returns `{ pid, exited: Promise<{code, signal}>, stop() }`, where `stop()` kills the process group the way `killTree` already does

The command is `process.execPath` with `[process.argv[1], "resume", <run>, "--no-prompt", "--repo", <repo>]`, and the env is the `serve` process's own env. Agents still get only the allow-listed env, because the harness layer filters it as before. The log file is `<runDir>/dashboard-resume.log`, appended to, with a header line per start (time and run id only).
`startControlPlane` takes an injected `launch(runId) => BackgroundProcess` so tests never spawn the real CLI. The CLI's `serve` wires the real one.

### D3. Driver lock
`src/run/lock.ts` provides `acquireRunLock(store, runId, via)` and returns a release function. The lock file is `<runDir>/driver.lock`, created with `openSync(..., "wx")`, and contains `{ pid, startedAt, via }`. If the file exists and `process.kill(pid, 0)` fails with `ESRCH`, the lock is stale: it's removed and acquisition is retried once. `isRunDriven(store, runId)` answers the same liveness question for the API. `startRun` (after `store.create`), `resume` and `approve` take the lock around driving and release it in `finally`. A held lock throws `RunBusyError`, which the CLI prints and exits 1 on. `archive` and `export` ignore `driver.lock` and `dashboard-resume.log`, because they copy only known files.

### D4. No-prompt channel
`NoPromptChannel implements ApprovalChannel` throws `NoPromptError` from `request()`. In `drive()`:
- the `awaiting_plan_approval` case catches it and returns the run unchanged. `planGate` changes no state before calling the channel, except snapshotting the plan draft, which is idempotent.
- `shipNow` catches it after `shipGate` has persisted `awaiting_human`/`resumeTo: shipping`, and returns the run.

It prints the "answer in a terminal" line in both cases. `resume --no-prompt` uses this channel and forces headless planning. This keeps the "No answer is not approval" rule for real prompts: `CliChannel` is unchanged.

### D5. Decision events
`recordHumanDecision(log, { approved, by, via, at })` appends `{ type: "approval", gate: "human", ok, role: "approver", data: { by, via, at, automated: false } }`. The reason is not recorded, which keeps the trace metadata-only, though `run.json` keeps the reason as before. CLI `approve` and `reject` use `userInfo().username` and `via: "cli"`. The dashboard uses the dialog name and `via: "dashboard"`. `rejectRun` gains the decider and records only after its state check passes.

### D6. HTTP handling
`handle()` becomes async (`Promise<Response>`) and receives the body. The listener reads at most 4096 bytes. Anything over that is 400 and the connection is closed. The order of checks is:
1. method or path pairing (405)
2. Host (403)
3. static routes
4. token (401)
5. for POST: `Origin` must be `http://127.0.0.1:<port>` or `http://localhost:<port>` (403), content type `application/json` (415), body a JSON object (400), field validation (400)
6. run lookup by exact match in `store.list()` (404)
7. state, ship-wait and lock checks (409)
8. action

There are no CORS headers. With a custom `Authorization` header and no CORS, a cross-origin page can't send the request at all. The Origin and content-type checks are defence in depth. `GET /api/whoami` returns `{ name: userInfo().username }`.

### D7. Dashboard
`board.ts` gains pure helpers:
- `cardActions(summary)`: approve and reject only when `state === "awaiting_human" && resumeTo !== "shipping" && !driving`
- `planApprovalCommands(summary)`
- `validateDecision({ name, reason })`

`page.ts` adds a `<dialog>`-style panel built with DOM APIs, not a `<form>`. It has the name input (prefilled from `/api/whoami`), the reason input for reject, Confirm and Cancel buttons, and an error line. The shared request helper becomes `api(path, { method?, body? })`, which always adds the bearer header and, for POST, `Content-Type: application/json`. The browser sets `Origin` itself. Cards show "Running…" while `driving` is true. The CSP is unchanged: `connect-src 'self'` allows the POST and `form-action 'none'` still applies.

### D8. Server lifetime
`startControlPlane` keeps the set of started processes and removes each one when it exits. `close()` calls `stop()` on every remaining process and awaits their exit before closing the listener. The `serve` banner becomes: "Dashboard can approve or reject runs waiting for you; plan and ship approvals stay in the terminal."

## Risk

high: adds the control plane's first mutating endpoints and its first process launching, and changes approval recording and run-driving (locking, no-prompt gates). A mistake could let a web page or another local user resolve runs, start agent work, or let a gate be decided without a person. This is mitigated by loopback binding, the token, Host and Origin checks, JSON-only bodies, no CORS, the driver lock, `NoPromptChannel`, and tests for each.

## Verification

- build: `npm run build`
- typecheck: `npm run typecheck`
- lint: `npm run lint`
- test: `npm run test`
- license: `npm run license:check`
- deps: `npm run deps:check`
- specs: `openspec validate --specs --strict`

## Assumptions

- Whoever holds the dashboard URL and token is trusted like a person at the CLI. The name typed in the dialog is recorded as given, as with the CLI's "Your name:" prompt.
- The default name is the OS user running `serve`, the same default the CLI uses.
- Runs waiting for ship approval (`resumeTo: "shipping"`) are out of scope for the buttons, including Reject, because rejecting there is a ship decision. Their cards keep the CLI commands.
- Continuing an approved run in a separate `resume --no-prompt` process, after the same decision step `approve` performs, counts as "the same process as the CLI".
- A short window between the server releasing the lock after `approveRun` and the child taking it is acceptable. If another driver takes the lock first, the child exits with "already running" and the run still progresses.
- Stopping `serve` should stop the runs it started rather than leave agent processes running unattended. Those runs stay resumable.
- `process.kill(pid, 0)` is an acceptable liveness check on Linux and macOS, the only supported platforms. Process-id reuse after a crash is rare enough to ignore.
- The log of a dashboard-started process stays in the run directory and is not served by the API, exported or archived.
- Requiring an `Origin` header on POST is fine because the only intended client is the dashboard page, and browsers always send `Origin` on POST.
- No new runtime dependency is needed. Node's `node:http`, `node:fs` and `node:os` are enough.
- The `--no-prompt` option belongs to `resume` only. The user objected to a gating flag on `serve`, not to an internal option on `resume`.
