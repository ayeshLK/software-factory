## Why

The control-plane dashboard shows which runs are waiting for a person, but resolving them means copying a command into a terminal. Now that the base dashboard exists, it should start taking write actions, beginning with the most common decision: approving or rejecting a run in **Needs you** (`awaiting_human`) with a button, with the same effect as the `approve` and `reject` CLI commands. The dashboard becomes another interface to the same engine, not a second engine.

## What Changes

- **BREAKING (spec):** the control plane is no longer read-only. Two mutating endpoints are added: `POST /api/runs/<run>/approve` and `POST /api/runs/<run>/reject`. Every other non-GET/HEAD request is still refused with 405. No new `serve` flag; decisions are always available.
- Needs-you cards and the detail panel get **Approve** and **Reject** buttons that open an in-page confirmation dialog with a required **Your name** field (prefilled with the OS user running `serve`) and, for Reject, an optional **Reason**.
- Reject calls the same function as `software-factory reject`. Approve performs the same decision step as `software-factory approve` (checks, stash, retries renewed, back to the state the run stopped from) and then continues the run in a background `software-factory resume <run> --no-prompt` process started through `src/platform`, with output in a log file in the run directory.
- A process started without a prompt (`--no-prompt`) that reaches the plan gate or a ship approval stops and leaves the run saved for `software-factory resume <run>` in a terminal, instead of treating the missing answer as a rejection.
- Runs waiting for ship approval (`resumeTo: shipping`) are not decided from the dashboard in this change; their cards keep showing the CLI commands.
- A per-run driver lock: only one process (`run`, `resume`, `approve`, or a dashboard-started resume) drives a run at a time; stale locks of dead processes are ignored.
- Stopping `serve` stops the processes it started; their runs stay resumable.
- Every Needs-you decision, from the CLI or the dashboard, is recorded in the trace with the decision, the name, `via` (`cli` or `dashboard`) and the time.
- The run list API gains `resumeTo` and `driving`; the `serve` banner and `docs/control-plane.md` are updated.

## Capabilities

### New Capabilities

### Modified Capabilities
- `control-plane`: mutating decision endpoints, decision dialog, request checks for them, run list fields, process lifetime; replaces the read-only requirement.
- `run-lifecycle`: one driver per run (lock), `--no-prompt` resume.
- `approval-policy`: Needs-you decisions recorded with name and channel; a process without a prompt stops at a gate instead of deciding.

## Impact

- Code: `src/control-plane/server.ts`, `page.ts`, `board.ts`; `src/orchestrator/drive.ts` (split approve into a decision step and driving); `src/approval/channel.ts` (no-prompt channel); new `src/run/lock.ts`; `src/platform` (start a background process with output to a file, stop it by process group); `src/cli.ts` (`--no-prompt`, lock, `serve` wiring and banner); `src/trace/events.ts` (summary fields).
- Docs: `docs/control-plane.md`, CLI help.
- Tests: control-plane, CLI, drive/approval, platform.
- Security: first mutating HTTP endpoints. Protected by loopback binding, per-start bearer token, Host check, Origin check, JSON content type, no CORS.

## Requirements Brief

**Type:** feature. The first write action in the control-plane dashboard; replaces the "read-only control plane" requirement.

**Outcome:** a person can resolve a run in **Needs you** (`awaiting_human`) from the dashboard with **Approve** and **Reject** buttons, with the same effect as `software-factory approve <run>` and `software-factory reject <run> --reason …`.

**In scope**
1. **Decision dialog.** Approve and Reject on the card and in the detail panel open an in-page confirmation with a **Your name** field (prefilled with the OS user running `serve`, editable, required non-blank) and, for Reject, an optional **Reason**. Cancel changes nothing.
2. **Reject** calls the same `rejectRun` as the CLI: the run moves to Failed with `rejected by a person: <reason>` (or `no reason given`); branch and trace stay.
3. **Approve** first runs the same checks `approve` does (run is waiting; not blocked with an unchanged branch). If one fails, the page shows the CLI's message and nothing changes. Otherwise the run is continued in a background process started through `src/platform`, with output in a log file in the run directory. The card then moves across the board as the run progresses.
4. **Gates in a dashboard-started run.** If that process reaches plan approval or a ship approval needing a person, it does not treat "no terminal" as a rejection; it stops with the run saved there and the card says to run `software-factory resume <run>` in a terminal.
5. **One driver per run.** A per-run lock lets only one process (`run`, `resume`, `approve`, dashboard) drive a run; a lock from a dead process is ignored. Dashboard shows "already running"; the CLI exits with a clear error.
6. **Lifetime.** Stopping `serve` stops the processes it started; the runs stay resumable with `software-factory resume <run>`.
7. **API and security.** `POST /api/runs/<run>/approve` and `POST /api/runs/<run>/reject` (JSON body with `name`, and optional `reason` for reject), with the existing bearer token, Host check and no-CORS, plus a JSON content type and a matching `Origin`. Other non-GET methods stay 405. No new flag; no `<form>` in the page.
8. **Audit.** Every Needs-you decision is recorded in the trace with decision, name, `via` (`dashboard` or `cli`) and time, from both dashboard and CLI.
9. **Spec and docs.** Control-plane read-only requirement, `docs/control-plane.md` and the `serve` banner updated; copyable CLI commands stay on cards.

**Out of scope (later):** plan and ship approval from the browser (including the second-reviewer flow), starting or resuming runs from the dashboard, showing the background process's log in the page.

**Assumptions:** the holder of the dashboard URL/token is trusted like a CLI user and the name they enter is recorded as given; the server never decides by itself; risk is high.
