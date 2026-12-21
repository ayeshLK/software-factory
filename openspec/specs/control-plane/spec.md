# control-plane Specification

## Purpose

Defines the factory's local control plane: a loopback-only server, started with `serve`, that shows a repository's runs, their progress, cost and pending human decisions through a read-only API and dashboard built on the persisted run state and trace.

## Requirements

### Requirement: Serve command
The factory SHALL provide a `serve` command that starts the control-plane server for the current repository, prints the dashboard address including the access token, and keeps serving until it is interrupted. `--port <n>` SHALL choose the port, where 0 means any free port.

#### Scenario: Server starts and prints its address
- **WHEN** a user runs `software-factory serve --port 0` inside a git repository
- **THEN** the output contains an address of the form `http://127.0.0.1:<port>/#token=<token>` and a request to that port is answered

#### Scenario: Invalid port
- **WHEN** a user runs `software-factory serve --port abc`
- **THEN** the command exits with a usage error and no server is started

#### Scenario: Listed in help
- **WHEN** a user runs `software-factory --help`
- **THEN** the `serve` command is listed with its usage and an example

### Requirement: Loopback only
The control-plane server SHALL listen on the IPv4 loopback address 127.0.0.1 only and SHALL offer no option to listen on any other address.

#### Scenario: Bound address
- **WHEN** the server has started
- **THEN** its listening address is 127.0.0.1

#### Scenario: Host option refused
- **WHEN** a user runs `software-factory serve --host 0.0.0.0`
- **THEN** the command exits with a usage error and no server is started

### Requirement: Access token
The server SHALL generate a new random access token of at least 128 bits each time it starts, and SHALL answer every API request that does not carry that token in the `Authorization: Bearer <token>` header with status 401 and no run data.

#### Scenario: Missing token
- **WHEN** a client requests `GET /api/runs` without an `Authorization` header
- **THEN** the response status is 401 and the body contains no run id

#### Scenario: Wrong token
- **WHEN** a client requests `GET /api/runs` with a bearer token different from the server's
- **THEN** the response status is 401

#### Scenario: Token in the query string is not accepted
- **WHEN** a client requests `GET /api/runs?token=<the correct token>` without an `Authorization` header
- **THEN** the response status is 401

#### Scenario: Token differs between starts
- **WHEN** the server is started twice
- **THEN** the two printed tokens differ

### Requirement: Request restrictions
The server SHALL refuse with status 403 any request whose `Host` header is not `127.0.0.1:<port>` or `localhost:<port>` for its own port, SHALL refuse with status 405 any method other than GET and HEAD, and SHALL send no `Access-Control-Allow-Origin` header on any response.

#### Scenario: Foreign host header
- **WHEN** a client sends a request with the correct token and `Host: attacker.example:<port>`
- **THEN** the response status is 403 and the body contains no run data

#### Scenario: Mutating method
- **WHEN** a client sends `POST /api/runs/<run>` with the correct token
- **THEN** the response status is 405 and the run's `run.json` is unchanged

#### Scenario: No CORS
- **WHEN** a client sends an authorised `GET /api/runs` with an `Origin` header
- **THEN** the response carries no `Access-Control-Allow-Origin` header

### Requirement: Run list API
`GET /api/runs` SHALL return a JSON array with one entry per run in the repository's run store, oldest first, each with the run id, state, reason when present, request text, tasks done and total, calls used, pull request URL when present, created and updated times, and whether the run waits for a person.

#### Scenario: Runs listed
- **GIVEN** a repository with two runs, one `done` with a pull request URL and one `awaiting_human` with a reason
- **WHEN** an authorised client requests `GET /api/runs`
- **THEN** the response is a JSON array of two entries in creation order whose ids, states, reasons, pull request URL and task counts match the runs' `run.json` files, and only the `awaiting_human` entry is marked as waiting for a person

#### Scenario: No runs
- **WHEN** an authorised client requests `GET /api/runs` in a repository that has no runs
- **THEN** the response is an empty JSON array with status 200

### Requirement: Run detail API
`GET /api/runs/<run>` SHALL return the run's persisted state including its tasks, and `GET /api/runs/<run>/events` SHALL return the run's trace events in order. A run id that is not in the run store SHALL be answered with status 404, without reading any path built from the id.

#### Scenario: Run detail
- **WHEN** an authorised client requests `GET /api/runs/<run>` for an existing run
- **THEN** the response body equals the run's `run.json` content, including every task's id, status and attempts

#### Scenario: Run events
- **WHEN** an authorised client requests `GET /api/runs/<run>/events` for a run whose trace has three events
- **THEN** the response is a JSON array of those three events in the order they were appended

#### Scenario: Unknown run
- **WHEN** an authorised client requests `GET /api/runs/does-not-exist`
- **THEN** the response status is 404

#### Scenario: Path traversal
- **WHEN** an authorised client requests `GET /api/runs/..%2F..%2Fetc/events`
- **THEN** the response status is 404 and no file outside the run store is read

### Requirement: Aggregate report API
`GET /api/report` SHALL return the same aggregate figures as `software-factory report --all`: first-pass rate per role, failures per gate and cost across the repository's runs.

#### Scenario: Report matches the CLI
- **GIVEN** a repository with finished runs
- **WHEN** an authorised client requests `GET /api/report`
- **THEN** the figures in the response equal those computed for `report --all` over the same runs

### Requirement: Metadata only
The control plane SHALL serve only run state, trace events and figures derived from them. It SHALL NOT serve evidence files, plan files, diffs, worktree files, harness session content, configuration or environment values, and SHALL answer any other path under `/api/` with status 404.

#### Scenario: Evidence is not served
- **GIVEN** a run whose trace references an evidence file
- **WHEN** an authorised client requests `GET /api/runs/<run>/evidence/<file>`
- **THEN** the response status is 404 and the body does not contain the evidence file's content

#### Scenario: Unknown API path
- **WHEN** an authorised client requests `GET /api/config`
- **THEN** the response status is 404

### Requirement: Read-only control plane
The control plane SHALL NOT change run state, the trace, the repository or any file. Approving, rejecting, resuming and starting runs SHALL remain CLI commands, and the dashboard SHALL show, for each run waiting for a person, the `approve` and `reject` commands that resolve it. The dashboard SHALL contain no form, and its buttons SHALL act only within the page (copying text, opening or closing panels) and SHALL send no request.

#### Scenario: Serving changes nothing
- **GIVEN** a repository with runs
- **WHEN** an authorised client requests every API endpoint for every run
- **THEN** every `run.json` and `events.jsonl` in the run store is byte-for-byte unchanged and no file was added to the run store

#### Scenario: Dashboard points to the CLI for decisions
- **GIVEN** a run in `awaiting_human`
- **WHEN** the dashboard page is requested with `GET /`
- **THEN** the page contains the text `software-factory approve` and `software-factory reject` used to render the commands for waiting runs, and contains no form or button that sends a non-GET request

#### Scenario: Only GET requests from the dashboard
- **WHEN** the dashboard page and script are requested
- **THEN** they contain no `<form`, no non-GET request method, no `XMLHttpRequest` and no `WebSocket`, and every request the script makes uses the same read helper that sends GET with the bearer token

### Requirement: Self-contained dashboard
`GET /` SHALL return an HTML dashboard, with its script served by the same server at `GET /app.js`, that loads no script, style, font or image from any other origin and uses no inline script, reads the access token from the URL fragment, sends it as a bearer token to the API, and refreshes the run list periodically. The page SHALL send a `Content-Security-Policy` that restricts connections to the server's own origin.

#### Scenario: No external resources
- **WHEN** a client requests `GET /`
- **THEN** the response is `text/html`, carries a `Content-Security-Policy` header with `default-src 'self'` or stricter, and the body references no `http://` or `https://` URL

#### Scenario: Page carries no data
- **GIVEN** a repository with runs
- **WHEN** a client requests `GET /` without a token
- **THEN** the response status is 200 and the body contains no run id

### Requirement: Board columns by run state
The dashboard SHALL show runs as a board of seven columns, in this order: Planning (`planning`), Plan approval (`awaiting_plan_approval`), Building (`building`), Needs you (`awaiting_human`), Shipping (`shipping`), Done (`done`) and Failed (`failed`). Each run SHALL appear in exactly the column for its state. Every column SHALL always be shown, with its name, a one-line subtitle and the number of runs it shows.

#### Scenario: Columns in lifecycle order
- **WHEN** the dashboard page is requested with `GET /`
- **THEN** the page contains the column names Planning, Plan approval, Building, Needs you, Shipping, Done and Failed in that order

#### Scenario: Runs placed by state
- **GIVEN** runs in the states `planning`, `building`, `awaiting_human` and `done`
- **WHEN** the board groups the run list
- **THEN** each run is in the column for its state only, and the Plan approval, Shipping and Failed columns are present with a count of 0

#### Scenario: Unknown state
- **GIVEN** a run summary whose state is not one of the seven run states
- **WHEN** the board groups the run list
- **THEN** the run is not placed in any column and the other runs are grouped normally

### Requirement: Card ordering within a column
Within each column, the dashboard SHALL order cards by their last update time, newest first. Runs with the same update time SHALL be ordered by run id.

#### Scenario: Newest first
- **GIVEN** two `building` runs, one updated at 10:00 and one at 11:00
- **WHEN** the board groups the run list
- **THEN** the run updated at 11:00 comes first in the Building column

### Requirement: Run cards
Each card SHALL show:
- the run id
- a title, which is the request text, falling back to the run id when there is no request text
- the tasks done and total, as a progress bar and as text with a percentage
- the number of calls used
- the last update as a relative time
- the reason, when present
- a pull request link, but only when the URL uses `http` or `https`

#### Scenario: Progress text
- **GIVEN** a run with 3 of 6 tasks done
- **WHEN** its card is rendered
- **THEN** the card's progress text is `3 / 6 · 50%`

#### Scenario: No tasks yet
- **GIVEN** a run with 0 tasks
- **WHEN** its card is rendered
- **THEN** the card's progress text reports 0 tasks and does not divide by zero

#### Scenario: Title fallback
- **GIVEN** a run whose request text is empty
- **WHEN** its card title is computed
- **THEN** the title is the run id

#### Scenario: Unsafe pull request URL
- **GIVEN** a run whose pull request URL is `javascript:alert(1)`
- **WHEN** its card is rendered
- **THEN** the card has no pull request link

#### Scenario: Relative time
- **GIVEN** a run updated 5 minutes before the current time
- **WHEN** its relative update time is computed
- **THEN** the text is `5 min ago`

### Requirement: Decisions highlighted
Cards in the Needs you column SHALL show the `software-factory approve <run>` and `software-factory reject <run>` commands, each with a copy button that copies that command to the clipboard. Run ids that are not plain words SHALL be quoted for the shell, as before. The Needs you column SHALL be visually set apart, and SHALL also be marked by its name and icon, so colour is not the only signal.

#### Scenario: Commands for a waiting run
- **GIVEN** a run `run-1` in `awaiting_human`
- **WHEN** its card's commands are computed
- **THEN** they are `software-factory approve run-1` and `software-factory reject run-1`

#### Scenario: Shell quoting
- **GIVEN** a waiting run whose id is `a b'c`
- **WHEN** its card's commands are computed
- **THEN** the id appears as `-- 'a b'\''c'` in both commands

### Requirement: Keyword filter
The dashboard SHALL provide a "Filter by keyword" input. It SHALL show only the cards whose run id, request text, state or reason contains the typed text, ignoring case. Column counts SHALL reflect the filtered cards. The filter SHALL be kept across periodic refreshes.

#### Scenario: Filter matches request text
- **GIVEN** runs whose requests are "Add login page" and "Fix CI"
- **WHEN** the filter text is `login`
- **THEN** only the "Add login page" run is shown and its column count is 1

#### Scenario: Empty filter
- **WHEN** the filter text is empty or only spaces
- **THEN** every run is shown

### Requirement: Summary strip
The dashboard SHALL show a summary strip with:
- the number of runs
- the number of runs waiting for a person
- the overall first-pass rate
- the total reported cost

The figures SHALL come from `/api/runs` and `/api/report`. A figure with no data SHALL be shown as `n/a`, not as 0%.

#### Scenario: No finished work
- **GIVEN** a report in which every role has zero units
- **WHEN** the summary strip is computed
- **THEN** the first-pass rate is shown as `n/a`

### Requirement: Run detail panel
Activating a card, with a click or with Enter or Space while it has keyboard focus, SHALL open a detail panel for that run. The panel SHALL be built from `GET /api/runs/<run>` and its events, and SHALL show:
- the title, run id and state
- the full request and reason
- the decision commands when the run is waiting
- each task's id, status and attempts, with progress
- the trace events in order, with type, time, task, gate and failure

#### Scenario: Panel content
- **GIVEN** a run with two tasks and three trace events, one of them a failed gate
- **WHEN** its detail panel is opened
- **THEN** the panel lists both tasks with their status and attempts, lists the three events in order with the failed gate marked as failed, and shows the reported cost as the sum of the events' `costUsd`

#### Scenario: Run disappears
- **GIVEN** an open detail panel
- **WHEN** a refresh finds that the run's detail request answers 404
- **THEN** the panel shows that the run could not be loaded, and the board keeps working

### Requirement: Detail panel sidebar
The detail panel SHALL include a sidebar with:
- the run's state
- the change name
- the branch and base branch
- the planner
- the created and updated times
- the calls used
- the total reported cost
- the pull request link, shown only for `http` or `https` URLs

A field that the run does not have SHALL be shown as `—`.

#### Scenario: Sidebar fields
- **GIVEN** a run with a change name, a workspace on branch `factory/x` with base `master`, and no pull request
- **WHEN** its detail panel is opened
- **THEN** the sidebar shows the change name, `factory/x` and `master`, and shows `—` for the pull request

### Requirement: Detail panel navigation
The open run SHALL be kept in the URL fragment as `run=<id>` next to `token=<token>`. Loading the page with that fragment SHALL open the panel for that run. Closing the panel SHALL remove `run` from the fragment and keep `token`. The panel SHALL close on Esc, on its close button and on a click outside it. While open, it SHALL hold keyboard focus, and when it closes, focus SHALL return to the card that opened it.

#### Scenario: Fragment round trip
- **GIVEN** the fragment `token=abc&run=run-1`
- **WHEN** the fragment is parsed and the run is then cleared
- **THEN** parsing yields token `abc` and run `run-1`, and the rebuilt fragment is `token=abc`

#### Scenario: Escape closes
- **WHEN** the dashboard script is requested with `GET /app.js`
- **THEN** it handles the `Escape` key to close the detail panel

### Requirement: Refresh keeps context
The dashboard SHALL refresh the run list every 3 seconds without clearing the filter text, the open detail panel or the panel's scroll position. An open detail panel SHALL refresh with the run list.

#### Scenario: Polling interval kept
- **WHEN** the dashboard script is requested with `GET /app.js`
- **THEN** it schedules a refresh every 3000 milliseconds

### Requirement: Visual design and accessibility
The dashboard SHALL:
- follow the system colour scheme, with dark and light themes
- use only system fonts and icons drawn in the page itself
- reduce motion when the user prefers reduced motion
- show every status as text or an icon label as well as a colour
- make cards keyboard focusable
- announce updates through a status region

#### Scenario: Themes and motion
- **WHEN** the dashboard page is requested with `GET /`
- **THEN** its styles include rules for `prefers-color-scheme` and `prefers-reduced-motion`, and the page uses no `@font-face` or `url(` reference to another origin

#### Scenario: Status region
- **WHEN** the dashboard page is requested with `GET /`
- **THEN** it contains an element with `role="status"`
