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
The server SHALL refuse with status 403 any request whose `Host` header is not `127.0.0.1:<port>` or `localhost:<port>` for its own port, and SHALL send no `Access-Control-Allow-Origin` header on any response. It SHALL accept POST only on `/api/runs/<run>/approve`, `/api/runs/<run>/reject` and `/api/runs/<run>/finish`, SHALL refuse with status 405 any method other than POST on those three paths, and any method other than GET and HEAD on every other path.

#### Scenario: Foreign host header
- **WHEN** a client sends a request with the correct token and `Host: attacker.example:<port>`
- **THEN** the response status is 403 and the body contains no run data

#### Scenario: Mutating method
- **WHEN** a client sends `POST /api/runs/<run>` with the correct token
- **THEN** the response status is 405 and the run's `run.json` is unchanged

#### Scenario: Wrong method on a decision path
- **WHEN** a client sends `GET /api/runs/<run>/approve`, `DELETE /api/runs/<run>/reject` or `GET /api/runs/<run>/finish` with the correct token
- **THEN** the response status is 405 and the run's `run.json` is unchanged

#### Scenario: No CORS
- **WHEN** a client sends an authorised `GET /api/runs` or `POST /api/runs/<run>/reject` with an `Origin` header
- **THEN** the response carries no `Access-Control-Allow-Origin` header

### Requirement: Run list API
`GET /api/runs` SHALL return a JSON array with one entry per run in the repository's run store, oldest first, each with the run id, state, reason when present, the state the run resumes to when present, title when present, request text, tasks done and total, calls used, pull request URL when present, created and updated times, the time it was finished when it is finished, whether the run waits for a person, and whether a live process is currently driving the run.

#### Scenario: Runs listed
- **GIVEN** a repository with two runs, one `done` with a pull request URL and one `awaiting_human` with a reason and resume state `building`
- **WHEN** an authorised client requests `GET /api/runs`
- **THEN** the response is a JSON array of two entries in creation order whose ids, states, reasons, resume state, pull request URL and task counts match the runs' `run.json` files, only the `awaiting_human` entry is marked as waiting for a person, and neither is marked as driven

#### Scenario: Driven run
- **GIVEN** a run whose driver lock is held by a live process
- **WHEN** an authorised client requests `GET /api/runs`
- **THEN** that run's entry is marked as driven

#### Scenario: No runs
- **WHEN** an authorised client requests `GET /api/runs` in a repository that has no runs
- **THEN** the response is an empty JSON array with status 200

#### Scenario: Finished time listed
- **GIVEN** a finished run, a run whose finish was interrupted, and an unfinished done run
- **WHEN** an authorised client requests `GET /api/runs`
- **THEN** only the finished run's entry has a finished time

#### Scenario: Title listed
- **GIVEN** a run with a title and a run without one
- **WHEN** an authorised client requests `GET /api/runs`
- **THEN** the first run's entry has its `title` and its full request, and the other entry has no `title`

### Requirement: Run detail API
`GET /api/runs/<run>` SHALL return the run's persisted state including its tasks, and `GET /api/runs/<run>/events` SHALL return the run's trace events in order. While the run waits on a stop that kept the coder's last step, the detail SHALL also carry that text. A run id that is not in the run store SHALL be answered with status 404, without reading any path built from the id.

#### Scenario: Run detail
- **WHEN** an authorised client requests `GET /api/runs/<run>` for an existing run that keeps nothing of a coder step
- **THEN** the response body equals the run's `run.json` content, including every task's id, status and attempts

#### Scenario: Run detail with the last coder step
- **GIVEN** a run that waits on a stop which kept a coder's reply of 5,000 characters
- **WHEN** an authorised client requests `GET /api/runs/<run>`
- **THEN** the body's `coderReport` object has the label line that `status` shows in `label`, the first 1,500 characters in `text`, and `true` in `cut`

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
The control plane SHALL serve only run state, trace events, figures derived from them, the server's operating-system user name at `GET /api/whoami`, and the cut text of a coder's last step in the detail of a run waiting on that stop. It SHALL NOT serve any other evidence, or plan files, diffs, worktree files, harness session content, log files of processes it started, configuration or environment values, and SHALL answer any other path under `/api/` with status 404.

#### Scenario: Evidence is not served
- **GIVEN** a run whose trace references an evidence file
- **WHEN** an authorised client requests `GET /api/runs/<run>/evidence/<file>`
- **THEN** the response status is 404 and the body does not contain the evidence file's content

#### Scenario: Coder text only in the detail
- **GIVEN** a run that waits on a stop of task 1.1 which kept a coder's reply holding a distinctive marker
- **WHEN** an authorised client requests `GET /api/runs`, the run's events and `GET /api/runs/<run>/evidence/1.1-coder-last.txt`
- **THEN** none of the three responses contains the marker

#### Scenario: Coder text gone after the stop
- **GIVEN** a run whose detail carried the coder's reply
- **WHEN** the run is rejected and an authorised client requests its detail again
- **THEN** the response has no `coderReport`

#### Scenario: Process log is not served
- **GIVEN** a run continued from the dashboard with a log file in its run directory
- **WHEN** an authorised client requests `GET /api/runs/<run>/log`
- **THEN** the response status is 404

#### Scenario: Unknown API path
- **WHEN** an authorised client requests `GET /api/config`
- **THEN** the response status is 404

#### Scenario: Who am I
- **WHEN** an authorised client requests `GET /api/whoami`
- **THEN** the response is a JSON object whose only field is `name`, equal to the operating-system user name of the server process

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
Within each column, the dashboard SHALL place finished runs after all others. Within each of these two groups it SHALL order cards by their last update time, newest first. Runs with the same update time SHALL be ordered by run id.

#### Scenario: Newest first
- **GIVEN** two `building` runs, one updated at 10:00 and one at 11:00
- **WHEN** the board groups the run list
- **THEN** the run updated at 11:00 comes first in the Building column

#### Scenario: Finished runs last
- **GIVEN** a done run updated at 10:00 and a finished done run updated at 11:00
- **WHEN** the board groups the run list
- **THEN** the unfinished run comes first in the Done column

### Requirement: Run cards
Each card SHALL lead with its title, followed by the run id in smaller, muted text, and SHALL show:
- as its title, the approved title, or else the request text, or else the run id, cut to three lines
- the tasks done and total, as a progress bar and as text with a percentage
- the number of calls used
- the last update as a relative time
- the reason, when present, cut to three lines (the detail panel shows it in full)
- a pull request link, but only when the URL uses `http` or `https`

#### Scenario: Progress text
- **GIVEN** a run with 3 of 6 tasks done
- **WHEN** its card is rendered
- **THEN** the card's progress text is `3 / 6 · 50%`

#### Scenario: No tasks yet
- **GIVEN** a run with 0 tasks
- **WHEN** its card is rendered
- **THEN** the card's progress text reports 0 tasks and does not divide by zero

#### Scenario: Approved title on the card
- **GIVEN** a run titled `Add a slugify helper` with a longer request
- **WHEN** its card is rendered
- **THEN** the card's title is `Add a slugify helper` and the card does not show the request

#### Scenario: Card without an approved title
- **GIVEN** a run without a title whose request is `Add login page`
- **WHEN** its card is rendered
- **THEN** the card's title is `Add login page`

#### Scenario: Title fallback
- **GIVEN** a run without a title whose request text is empty
- **WHEN** its card title is computed
- **THEN** the title is the run id

#### Scenario: Markup in a card title
- **GIVEN** a run titled `Add <img src=x onerror=alert(1)> support`
- **WHEN** its card is rendered
- **THEN** the title appears as typed, and the card has no image made from it

#### Scenario: Unsafe pull request URL
- **GIVEN** a run whose pull request URL is `javascript:alert(1)`
- **WHEN** its card is rendered
- **THEN** the card has no pull request link

#### Scenario: Relative time
- **GIVEN** a run updated 5 minutes before the current time
- **WHEN** its relative update time is computed
- **THEN** the text is `5 min ago`

#### Scenario: Title before run id
- **GIVEN** a run `run-1` titled `Add a slugify helper`
- **WHEN** its card is rendered
- **THEN** the title is the first text on the card, `run-1` is the next, and the run id has the smaller, muted text style

#### Scenario: Long reason
- **GIVEN** a run whose reason is 1,000 characters long
- **WHEN** its card is rendered and its detail panel is opened
- **THEN** the styles limit the card's reason to three lines, and the panel shows the whole reason without that limit

#### Scenario: Long request as the title
- **GIVEN** a run without a title whose request is 3,000 characters long and ends in `needle`
- **WHEN** its card is rendered, the filter text is `needle`, and its detail panel is opened
- **THEN** the styles limit the card's title to three lines at every window width, the run is still shown, and the panel's Request section shows the whole request without that limit

#### Scenario: Unbroken title
- **GIVEN** a run without a title whose request is one string of 500 characters without spaces
- **WHEN** its card is rendered
- **THEN** the styles let the title break anywhere and limit it to three lines, so that it neither widens the card nor runs out of it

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
The dashboard SHALL provide a "Filter by keyword" input. It SHALL show only the cards whose run id, title, request text, state, column name or reason contains the typed text, ignoring case. Column counts SHALL reflect the filtered cards. The filter SHALL be kept across periodic refreshes.

#### Scenario: Filter matches request text
- **GIVEN** runs whose requests are "Add login page" and "Fix CI"
- **WHEN** the filter text is `login`
- **THEN** only the "Add login page" run is shown and its column count is 1

#### Scenario: Filter matches the title
- **GIVEN** a run titled `Add a slugify helper` whose request is `See notes/21.md`
- **WHEN** the filter text is `SLUGIFY`, and then `notes/21`
- **THEN** the run is shown both times

#### Scenario: Empty filter
- **WHEN** the filter text is empty or only spaces
- **THEN** every run is shown

#### Scenario: Filter matches the column name
- **GIVEN** a run in `awaiting_human`, a run in `awaiting_plan_approval` and a run in `building`, whose other fields hold none of the filter texts
- **WHEN** the filter text is `Needs you`, `NEEDS YOU`, `awaiting_human` and then `Plan approval`
- **THEN** the first three each show only the `awaiting_human` run, and the last shows only the `awaiting_plan_approval` run

### Requirement: Summary strip
The dashboard SHALL show a summary strip with:
- the number of runs, whatever the filter says
- the overall first-pass rate
- the total reported cost

The figures SHALL come from `/api/runs` and `/api/report`. A figure with no data SHALL be shown as `n/a`, not as 0%. The strip SHALL have no single figure for runs that wait for a person; the waiting work counts show them.

#### Scenario: No finished work
- **GIVEN** a report in which every role has zero units
- **WHEN** the summary strip is computed
- **THEN** the first-pass rate is shown as `n/a`

#### Scenario: No single waiting figure
- **WHEN** the dashboard page is requested with `GET /`
- **THEN** the page shows the labels Runs, First-pass rate and Total reported cost, and does not contain `Waiting for a person`

### Requirement: Run detail panel
Activating a card, with a click or with Enter or Space while it has keyboard focus, SHALL open a detail panel for that run. The panel SHALL be built from `GET /api/runs/<run>` and its events, and SHALL show:
- the title, run id and state
- the full request, and the reason when there is one
- the decision commands when the run is waiting
- the run's work items, with progress, or `No tasks yet`
- the events of the current work item or stage, with type, time, task, gate and failure

#### Scenario: Panel content
- **GIVEN** a run with two tasks, the second in progress, and trace events for both, one of the second task's being a failed gate
- **WHEN** its detail panel is opened
- **THEN** the panel lists both tasks with their status and attempts, lists only the second task's events with the failed gate marked as failed, and shows the reported cost as the sum of `costUsd` over all of the run's events

#### Scenario: No reason
- **GIVEN** a run without a reason
- **WHEN** its detail panel is opened
- **THEN** the panel has no Reason section

#### Scenario: Run disappears
- **GIVEN** an open detail panel
- **WHEN** a refresh finds that the run's detail request answers 404
- **THEN** the panel shows that the run could not be loaded, and the board keeps working

#### Scenario: Panel of a run with no tasks
- **GIVEN** a run without tasks, and a run with two tasks of which none is done
- **WHEN** the detail panel of each is opened
- **THEN** the first panel's Tasks section shows `No tasks yet`, no progress bar and no `0 / 0`, and the second shows `0 / 2 · 0%` and not `No tasks yet`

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

### Requirement: Decision request checks
A POST to a decision path or to the finish path SHALL be refused, with no change, with status 403 when its `Origin` header is missing or is not `http://127.0.0.1:<port>` or `http://localhost:<port>`, with status 415 when its content type is not `application/json`, and with status 400 when its body is larger than 4096 bytes or is not a JSON object. The token check SHALL apply as for every API request.

#### Scenario: Foreign or missing origin
- **GIVEN** a run in `awaiting_human`
- **WHEN** a client sends `POST /api/runs/<run>/reject` with the correct token and JSON body but with `Origin: http://attacker.example` or no `Origin` header
- **THEN** the response status is 403 and the run's `run.json` and `events.jsonl` are unchanged

#### Scenario: Wrong content type
- **GIVEN** a run in `awaiting_human`
- **WHEN** a client sends `POST /api/runs/<run>/reject` with the correct token and origin and `Content-Type: text/plain`
- **THEN** the response status is 415 and the run is unchanged

#### Scenario: Oversized or malformed body
- **WHEN** a client sends an authorised `POST /api/runs/<run>/reject` whose body is 5000 bytes, or is `[1]`, or is not valid JSON
- **THEN** the response status is 400 and the run is unchanged

#### Scenario: Decision without token
- **WHEN** a client sends `POST /api/runs/<run>/approve` with a correct origin and content type but no `Authorization` header
- **THEN** the response status is 401 and the run is unchanged

#### Scenario: Finish request checks
- **GIVEN** a done run that could be finished
- **WHEN** a client posts to its finish path without a token, with a foreign `Origin`, or with `Content-Type: text/plain`
- **THEN** the response statuses are 401, 403 and 415, and the run and its worktree are unchanged

### Requirement: Requests that read change nothing
GET and HEAD requests SHALL NOT change run state, the trace, the repository or any file. The dashboard script SHALL send every request through one helper that adds the bearer token, SHALL contain no `<form`, `XMLHttpRequest` or `WebSocket`, and its only non-GET requests SHALL be POSTs to the two decision paths and the finish path.

#### Scenario: Serving changes nothing
- **GIVEN** a repository with runs
- **WHEN** an authorised client requests every GET endpoint for every run
- **THEN** every `run.json` and `events.jsonl` in the run store is byte-for-byte unchanged and no file was added to the run store

#### Scenario: Only decision POSTs from the dashboard
- **WHEN** the dashboard page and script are requested
- **THEN** they contain no `<form`, no `XMLHttpRequest` and no `WebSocket`, the only request method other than GET in the script is POST, and POST is used only with the `approve`, `reject` and `finish` paths

### Requirement: Decision endpoints
`POST /api/runs/<run>/reject` and `POST /api/runs/<run>/approve` SHALL resolve a run in `awaiting_human` with the same effect as the `reject` and `approve` CLI commands and answer 200 with the run's updated summary. The body SHALL carry `name`, not blank after trimming and at most 100 characters, and a reject body MAY carry `reason`, at most 500 characters; otherwise the answer SHALL be 400 with no change. An unknown run SHALL be answered with 404 without reading any path built from the id.

#### Scenario: Reject from the dashboard
- **GIVEN** a run in `awaiting_human` with resume state `building`
- **WHEN** an authorised client posts `{"name":"Ada","reason":"not needed"}` to `/api/runs/<run>/reject`
- **THEN** the response status is 200, the run is `failed` with reason `rejected by a person: not needed`, and its branch is unchanged

#### Scenario: Reject without a reason
- **WHEN** an authorised client posts `{"name":"Ada"}` to `/api/runs/<run>/reject` for a waiting run
- **THEN** the run's reason is `rejected by a person: no reason given`

#### Scenario: Blank name
- **WHEN** an authorised client posts `{"name":"   "}` to `/api/runs/<run>/approve` for a waiting run
- **THEN** the response status is 400 and the run is unchanged

#### Scenario: Approve continues the run
- **GIVEN** a run in `awaiting_human` with resume state `building` and a task that ran out of retries
- **WHEN** an authorised client posts `{"name":"Ada"}` to `/api/runs/<run>/approve`
- **THEN** the response status is 200, the run is in `building` with that task `pending` and 0 attempts, and exactly one background process is started to resume the run without a prompt, with its output written to a log file in the run's directory

#### Scenario: Unknown run
- **WHEN** an authorised client posts a valid body to `/api/runs/does-not-exist/approve`
- **THEN** the response status is 404 and no process is started

### Requirement: Decision refusals
A decision endpoint SHALL answer 409, change nothing and start no process when the run is not in `awaiting_human`, when it waits for ship approval (its resume state is `shipping`), when a live process holds its driver lock, or when the checks of the `approve` command refuse the run, in which case the body SHALL carry the message the CLI prints.

#### Scenario: Run not waiting
- **GIVEN** a run in `building`
- **WHEN** an authorised client posts a valid body to `/api/runs/<run>/approve`
- **THEN** the response status is 409, the run is unchanged and no process is started

#### Scenario: Ship approval stays in the terminal
- **GIVEN** a run in `awaiting_human` with resume state `shipping`
- **WHEN** an authorised client posts a valid body to `/api/runs/<run>/approve` or `/api/runs/<run>/reject`
- **THEN** the response status is 409, the run is unchanged and no process is started

#### Scenario: Already driven
- **GIVEN** a waiting run whose driver lock is held by a live process
- **WHEN** an authorised client posts a valid body to `/api/runs/<run>/approve`
- **THEN** the response status is 409, the body says the run is already running, and no process is started

#### Scenario: Blocked and unchanged
- **GIVEN** a run blocked by the final checks whose branch has not changed since
- **WHEN** an authorised client posts a valid body to `/api/runs/<run>/approve`
- **THEN** the response status is 200, the run continues and one process is started, because `approve` re-runs the final checks on an unchanged branch instead of refusing it

### Requirement: Decision buttons
Cards in the Needs you column, and the detail panel of such a run, SHALL show Approve and Reject buttons unless the run waits for ship approval or is being driven, in which case the CLI commands remain the way to decide and a driven run is marked as running.

#### Scenario: Buttons for a waiting run
- **GIVEN** a run in `awaiting_human` with resume state `building` that is not driven
- **WHEN** its card's actions are computed
- **THEN** they include approve and reject

#### Scenario: No buttons for ship approval
- **GIVEN** a run in `awaiting_human` with resume state `shipping`
- **WHEN** its card's actions are computed
- **THEN** they include neither approve nor reject, and the CLI commands are still shown

#### Scenario: No buttons while driven
- **GIVEN** a run in `awaiting_human` that is marked as driven
- **WHEN** its card's actions are computed
- **THEN** they include neither approve nor reject and the card is marked as running

### Requirement: Decision dialog
Each decision button SHALL open a confirmation dialog in the page with a required "Your name" field, prefilled from `GET /api/whoami`, and for Reject an optional "Reason" field. Confirming SHALL send the decision through the shared request helper; cancelling SHALL send nothing. On failure the dialog SHALL show the server's message; on success it SHALL close and refresh the board.

#### Scenario: Blank name not sent
- **GIVEN** the decision dialog is open
- **WHEN** the name field is blank or only spaces and the person confirms
- **THEN** the decision is not valid, no request is sent and the dialog says a name is required

#### Scenario: Reason too long
- **WHEN** a reject decision with a reason of 501 characters is validated
- **THEN** it is not valid and the dialog says the reason is too long

### Requirement: Plan approval left to the terminal
Cards in the Plan approval column whose run is not being driven SHALL show the `software-factory resume <run>` command with a copy button and a note that the plan is answered in a terminal.

#### Scenario: Plan approval command
- **GIVEN** a run `run-2` in `awaiting_plan_approval` that is not being driven
- **WHEN** its card's commands are computed
- **THEN** they are `software-factory resume run-2`

### Requirement: Dashboard-started processes end with the server
The server SHALL start background processes only for the approve endpoint, only through the platform module, and SHALL stop every process it started, with its process group, when it shuts down. A run whose process was stopped this way SHALL stay resumable with `software-factory resume <run>`. The finish endpoint SHALL start no background process.

#### Scenario: Shutdown stops children
- **GIVEN** the server started a background process for an approved run that is still running
- **WHEN** the server is stopped
- **THEN** that process is no longer running and the run's driver lock is no longer held by a live process

### Requirement: Work item rows
The detail panel SHALL show each work item's id, description, status and number of attempts. A description longer than two lines SHALL be cut to two lines, with a keyboard-operable control that expands and collapses it. An expanded description SHALL stay expanded across periodic refreshes. An item without a description SHALL show its id, status and attempts only.

#### Scenario: Item with a description
- **GIVEN** a run whose task `1.1` has the description `Implement slugify`, is done and took 2 attempts
- **WHEN** its detail panel is opened
- **THEN** the item shows `1.1`, `Implement slugify`, `Done` and `2 attempts`

#### Scenario: Item without a description
- **GIVEN** a run whose tasks have no description
- **WHEN** its detail panel is opened
- **THEN** each item shows its id, status and attempts, and no `undefined` or empty description

#### Scenario: Long description
- **WHEN** the dashboard page and script are requested
- **THEN** the styles limit a collapsed description to two lines, and the script provides a button that reports its state with `aria-expanded`

### Requirement: Work item status
Each work item SHALL show one status as text, an icon and a colour: Pending (grey), In progress (orange), Needs you (yellow, with the warning icon and a tinted background), Done (green), Failed (red) or Abandoned (red). The current item of a run in `awaiting_human` SHALL be shown as Needs you, and that of a `failed` run as Failed. The colours SHALL be defined for the dark and the light theme.

#### Scenario: Status while building
- **GIVEN** a `building` run with a done, an in-progress and a pending task
- **WHEN** the item statuses are computed
- **THEN** they are Done, In progress and Pending

#### Scenario: Run waits on an item
- **GIVEN** a run in `awaiting_human` that stopped on an in-progress task
- **WHEN** the item statuses are computed
- **THEN** that task is Needs you and the other tasks keep their own status

#### Scenario: Run failed on an item
- **GIVEN** a `failed` run that stopped on an in-progress task
- **WHEN** the item statuses are computed
- **THEN** that task is Failed

#### Scenario: Abandoned item
- **GIVEN** a run with an abandoned task
- **WHEN** the item statuses are computed
- **THEN** that task is Abandoned

#### Scenario: Distinct colours
- **WHEN** the dashboard page is requested with `GET /`
- **THEN** its styles give in-progress and needs-you items different colours in both the dark and the light theme, and give needs-you items a tinted background

### Requirement: Events of the current work item
While a run has a current work item, the detail panel SHALL show only that item's events, from all of its attempts, newest first. The current item is the one in progress or, when a run stopped with none in progress, the unfinished item its latest stop or escalation event names. The panel SHALL follow the current item on each refresh without being reopened.

#### Scenario: Only the current item
- **GIVEN** a `building` run with task `1.1` done, task `1.2` in progress on its second attempt, and events for both
- **WHEN** the shown events are computed
- **THEN** they are the events of `1.2` from both attempts, newest first, and none of `1.1`

#### Scenario: Next item takes over
- **GIVEN** the same run after `1.2` is done and `1.3` has started
- **WHEN** the shown events are computed again
- **THEN** they are the events of `1.3` only

#### Scenario: Stopped item keeps its events
- **GIVEN** a run in `awaiting_human` or `failed` that stopped on task `1.2` while it was in progress
- **WHEN** the shown events are computed
- **THEN** they are the events of `1.2`, newest first

#### Scenario: Stopped before a new attempt
- **GIVEN** a `failed` run whose unfinished task `1.2` is pending and whose latest `stopped` event names `1.2`
- **WHEN** the shown events are computed
- **THEN** they are the events of `1.2`, newest first

### Requirement: Events when no work item is current
When a run has no current work item, the detail panel SHALL show only the present stage's events, newest first: those that belong to none of the run's work items and come after the latest completed work item or from the latest follow-up round start on, whichever is later. A `done` run SHALL show no events. When there is nothing to show for a run that is not done, the panel SHALL say so.

#### Scenario: Planning
- **GIVEN** a `planning` run without tasks and with three planning events
- **WHEN** the shown events are computed
- **THEN** they are those three events, newest first

#### Scenario: Shipping
- **GIVEN** a run in `shipping` whose tasks are all done, with a `final-verification` gate event after the last `task.done` event
- **WHEN** the shown events are computed
- **THEN** they include the `final-verification` event and no event of any task or of planning

#### Scenario: Follow-up round
- **GIVEN** a `building` run in a follow-up round whose tasks are all done, with shipping events, then a `follow-up.start` event, then events of the work item `follow-up`
- **WHEN** the shown events are computed
- **THEN** they are the `follow-up.start` event and those after it, newest first

#### Scenario: Done run
- **GIVEN** a `done` run with events
- **WHEN** its detail panel is opened
- **THEN** no events are shown and the panel has no Events section

### Requirement: Finish endpoint
`POST /api/runs/<run>/finish` SHALL finish a run with the same effect as the `finish` command without `--discard`, record the dashboard as the source, and answer 200 with the run's updated summary. The body SHALL carry `name`, not blank after trimming and at most 100 characters; otherwise the answer SHALL be 400 with no change. An unknown run SHALL be answered with 404 without reading any path built from the id.

#### Scenario: Finish from the dashboard
- **GIVEN** a done run whose pull request is merged and whose worktree is clean
- **WHEN** an authorised client posts `{"name":"Ada"}` to `/api/runs/<run>/finish`
- **THEN** the response status is 200, the summary marks the run as finished, its worktree and branch are gone, and its record names Ada and the dashboard

#### Scenario: Finish with a blank name
- **WHEN** an authorised client posts `{"name":"  "}` to `/api/runs/<run>/finish`
- **THEN** the response status is 400 and the run and its worktree are unchanged

#### Scenario: Finish an unknown run
- **WHEN** an authorised client posts a valid body to `/api/runs/does-not-exist/finish`
- **THEN** the response status is 404

### Requirement: Finish refusals
The finish endpoint SHALL answer 409 with the message the CLI prints, and change nothing, whenever finishing is refused. It SHALL offer no way to discard uncommitted changes.

#### Scenario: Refused by the server
- **GIVEN** a run in `building`, a done run with an open pull request, and a done run whose driver lock is held by a live process
- **WHEN** an authorised client posts a valid body to each one's finish path
- **THEN** each response status is 409 with the reason, and no run or worktree is changed

#### Scenario: Uncommitted changes stay in the terminal
- **GIVEN** a failed run whose worktree has uncommitted changes
- **WHEN** an authorised client posts `{"name":"Ada","discard":true}` to `/api/runs/<run>/finish`
- **THEN** the response status is 409, the message names the CLI's `--discard` option, and the changes still exist

### Requirement: Finish button
Cards in the Done and Failed columns SHALL show a Finish button unless the run is finished or is being driven. It SHALL open the confirmation dialog, which SHALL say that the run's worktrees and local branches will be removed, that its history is kept, and that the run cannot be continued afterwards. When the run's plan has not been archived, the dialog SHALL also say so and show the `archive-plan` command.

#### Scenario: Button on ended runs
- **GIVEN** a `done` and a `failed` run that are neither finished nor driven
- **WHEN** their cards' actions are computed
- **THEN** both include finish

#### Scenario: No finish button
- **GIVEN** a finished run, a driven done run and an `awaiting_human` run
- **WHEN** their cards' actions are computed
- **THEN** none includes finish

#### Scenario: Unarchived plan in the dialog
- **GIVEN** a done run with a pull request, an OpenSpec plan and no `archive.pr` event
- **WHEN** the dialog's warning is computed
- **THEN** it contains `software-factory archive-plan <run>`, and it is empty for the same run with an `archive.pr` event

### Requirement: Finished cards
A finished run SHALL stay in the column for its state and be counted there. Its card SHALL be shown in grey and carry the text `Finished`, and its detail panel SHALL still open. The grey text SHALL stay readable in the dark and the light theme.

#### Scenario: Finished card stays in its column
- **GIVEN** a finished done run and an unfinished done run
- **WHEN** the board groups the run list
- **THEN** both are in the Done column and its count is 2

#### Scenario: Grey and labelled
- **WHEN** the dashboard page and script are requested
- **THEN** the script marks a finished run's card and adds the text `Finished`, and the styles give marked cards the theme's muted text colour, a border and a background that differ from other cards

### Requirement: Coder text in the detail panel
The detail panel of a run whose detail carries the coder's last step SHALL show it in a section headed `Coder's last step`, directly after the Reason section, with the label, the text and, when it was cut, a note saying so. The text SHALL be shown as plain text with its line breaks, and never as markup or links.

#### Scenario: Reply shown
- **GIVEN** a run that waits on a stop which kept a reply of two lines
- **WHEN** its detail panel is opened
- **THEN** a `Coder's last step` section after the Reason section shows the claim label and both lines

#### Scenario: Cut reply noted
- **GIVEN** a run that waits on a stop which kept a reply of 5,000 characters
- **WHEN** its detail panel is opened
- **THEN** the section shows the first 1,500 characters and a note that the text was cut

#### Scenario: Error shown
- **GIVEN** a run that waits on a stop which kept the error of a failed coder step
- **WHEN** its detail panel is opened
- **THEN** the section shows the error label and the error, and not the claim label

#### Scenario: Empty reply shown
- **GIVEN** a run that waits on a stop whose last coder step gave no reply
- **WHEN** its detail panel is opened
- **THEN** the section shows `the coder's last step gave no reply`

#### Scenario: Markup is inert
- **GIVEN** a reply that holds `<img src=x onerror=alert(1)>` and `[link](https://example.com)`
- **WHEN** the detail panel shows it
- **THEN** both appear as typed, and the panel has no image or link made from them

#### Scenario: Nothing kept
- **GIVEN** a run whose detail has no `coderReport`
- **WHEN** its detail panel is opened
- **THEN** the panel has no `Coder's last step` section

### Requirement: Approved title in the detail panel
The heading of the detail panel SHALL be the run's approved title, as plain text and never as markup, and SHALL fall back as the card's title does. The panel SHALL show the full request whether or not the run has a title.

#### Scenario: Heading with a title
- **GIVEN** a run titled `Add a slugify helper` with a request of 500 characters
- **WHEN** its detail panel is opened
- **THEN** the heading is `Add a slugify helper` and the Request section shows the whole request

#### Scenario: Heading without a title
- **GIVEN** a run without a title whose request is `Add login page`
- **WHEN** its detail panel is opened
- **THEN** the heading and the Request section both show `Add login page`

#### Scenario: Markup in the heading
- **GIVEN** a run titled `Add <img src=x onerror=alert(1)> support`
- **WHEN** its detail panel is opened
- **THEN** the heading shows the title as typed, and the panel has no image made from it

### Requirement: Compact commands on cards
The commands on cards SHALL be laid out compactly, in smaller text than the rest of the card, and SHALL wrap when they do not fit. No command SHALL be shortened or hidden, and each SHALL keep its copy button.

#### Scenario: Whole commands on the card
- **GIVEN** a run in `awaiting_human` with a run id of 60 characters
- **WHEN** its card is rendered
- **THEN** the card shows both commands with the whole run id, each with its own copy button that copies the whole command

#### Scenario: Compact command styles
- **WHEN** the dashboard page is requested with `GET /`
- **THEN** its styles give commands on cards a smaller text size than the card's, let them wrap, and do not clip, truncate or hide them

### Requirement: Card state
A card SHALL show its run's state once, as a text label together with a coloured edge, using the first of these that applies:
- Finished, when the run is finished
- Running, when the run is being driven
- Waiting, when the run is in `awaiting_human` or `awaiting_plan_approval`
- Failed, when the run is in `failed`

A card to which none applies SHALL have neither the label nor the edge.

#### Scenario: State of a card
- **GIVEN** runs that are not driven or finished, in `awaiting_human`, `awaiting_plan_approval` and `failed`, and a driven run in `building`
- **WHEN** their cards are rendered
- **THEN** they are labelled `Waiting`, `Waiting`, `Failed` and `Running…`, and each is marked for the matching edge

#### Scenario: Priority of states
- **GIVEN** a driven run in `awaiting_human`, a driven run in `failed`, and a finished run in `failed`
- **WHEN** their cards are rendered
- **THEN** the first two are labelled `Running…` only, and the third is labelled `Finished` only

#### Scenario: No state to show
- **GIVEN** runs in `planning`, `building`, `shipping` and `done` that are neither driven nor finished
- **WHEN** their cards are rendered
- **THEN** none has a state label or is marked for an edge

#### Scenario: State label shown once
- **GIVEN** a driven run and a finished run
- **WHEN** their cards are rendered
- **THEN** the text `Running…` appears once on the first card and `Finished` appears once on the second

### Requirement: Card state edge
Running, waiting and failed cards SHALL have edges of different colours, defined for the dark and the light theme. The edge of a finished card SHALL be grey. An edge SHALL keep its colour while the card is hovered or holds keyboard focus.

#### Scenario: Edge colours
- **WHEN** the dashboard page is requested with `GET /`
- **THEN** its styles give running, waiting and failed cards edges in three different colours, each defined for both themes, give finished cards an edge in the theme's muted colour, and keep these edges on hover and focus

### Requirement: Page layout
The page header SHALL hold the title, the three summary figures, the three waiting work shortcuts and the filter in one row on wide windows, and SHALL wrap them on narrow ones. The board SHALL fill the window height that the header, the status line and the refresh warning, when there is one, leave, and SHALL scroll within itself.

#### Scenario: Header row
- **WHEN** the dashboard page is requested with `GET /`
- **THEN** the page header contains the title, the three summary figures, the three shortcuts and the filter, and its styles lay them out as a row that wraps

#### Scenario: Board height
- **WHEN** the dashboard page is requested with `GET /`
- **THEN** its styles make the page as tall as the window and the board take the remaining height with its own scrolling, and no style sets the board's height to `65vh`

### Requirement: Rejection is final
The Reject dialog SHALL say that rejecting marks the run as failed, that the run cannot be reopened and that its branch stays unchanged. Its confirm button SHALL read `Reject run`. The Approve and Finish dialogs SHALL keep their own text and a confirm button that reads `Confirm`.

#### Scenario: Reject dialog text
- **WHEN** the Reject dialog is opened
- **THEN** it shows `Rejecting marks the run as failed. It cannot be reopened. Its branch stays unchanged.`, its confirm button reads `Reject run`, and the name and optional reason fields are shown

#### Scenario: Other dialogs unchanged
- **GIVEN** the Reject dialog was opened and cancelled
- **WHEN** the Approve dialog is opened, and then the Finish dialog
- **THEN** both confirm buttons read `Confirm`, neither dialog shows the text about rejecting or the reason field, the Approve dialog shows no explanation, and the Finish dialog shows its own explanation

### Requirement: Refresh warning
When a refresh of the run list fails, the dashboard SHALL show a warning between the page header and the board, apart from the status line, with the error and the local date and time of the last successful refresh. The warning SHALL stay until a refresh of the run list succeeds or the token changes. A failure of the report request alone SHALL NOT show it.

#### Scenario: Failed refresh
- **GIVEN** a board whose run list was loaded
- **WHEN** the next refresh of the run list fails with the message `Server gone.`
- **THEN** the warning shows `Server gone.` and the local date and time of the last successful refresh, and the board still shows its cards

#### Scenario: Filtering and copying keep the warning
- **GIVEN** a shown refresh warning
- **WHEN** the person types in the filter and then copies a command
- **THEN** the status line shows the result count and then the copy message, and the warning is unchanged

#### Scenario: Repeated failure
- **GIVEN** a shown refresh warning
- **WHEN** the next refresh fails with the same message
- **THEN** the warning keeps the same text and time, and is not written again, so that it is not announced again

#### Scenario: Successful refresh clears the warning
- **GIVEN** a shown refresh warning
- **WHEN** a later refresh of the run list succeeds
- **THEN** the warning is empty, and a failure after that shows the time of this later refresh

#### Scenario: Report failure alone
- **WHEN** the run list request succeeds and the report request fails
- **THEN** no refresh warning is shown

#### Scenario: Token change clears the warning
- **GIVEN** a shown refresh warning
- **WHEN** the token in the address changes
- **THEN** the warning is cleared, and if the first refresh with the new token fails, the warning says that no refresh has succeeded yet

### Requirement: Runs not loaded yet
Until a refresh of the run list has succeeded, the dashboard SHALL NOT say that there are no runs. When the first refresh fails, the refresh warning SHALL say that no refresh has succeeded yet, and the status line SHALL no longer say that runs are loading.

#### Scenario: First refresh fails
- **WHEN** the first refresh of the run list fails and the person then types in the filter
- **THEN** the warning shows the error and says that no refresh has succeeded yet, and the status line shows neither `Loading runs…` nor `No runs yet.`

#### Scenario: No runs
- **WHEN** the first refresh succeeds with an empty run list
- **THEN** the status line shows `No runs yet.` and no refresh warning is shown

### Requirement: Equal column widths
All seven columns SHALL have the same width, whether or not they show cards, and SHALL share the board's width equally. No column SHALL be narrower than 15rem; when the columns do not fit, the board SHALL scroll sideways. Every column SHALL show its whole name, subtitle and count.

#### Scenario: One width for every column
- **WHEN** the dashboard page is requested with `GET /`
- **THEN** its styles give every column the same width rules, with a minimum of 15rem and an equal share of the spare width, let the board scroll sideways, and hide no part of a column's heading

#### Scenario: Width does not follow the cards
- **GIVEN** a board whose only run is in `building`
- **WHEN** the board is rendered, the filter text then matches no run, and the filter is cleared
- **THEN** no column is ever marked as empty or styled differently for having no cards, and the counts follow the filter

### Requirement: Waiting work counts
The page header SHALL show three counts over all runs, whatever the filter says:
- Plan approval: every run in `awaiting_plan_approval`, driven or not
- Needs you: every run in `awaiting_human`, driven or not, including runs that wait for ship approval
- Failed: every run in `failed`, including finished runs

A count SHALL be `n/a` until a run list has loaded, and SHALL NOT wait for the report.

#### Scenario: One stopped plan
- **GIVEN** a repository whose only run is in `awaiting_plan_approval` and is not driven
- **WHEN** the run list has loaded
- **THEN** the header shows Plan approval with 1, Needs you with 0 and Failed with 0

#### Scenario: What each count includes
- **GIVEN** a driven and an undriven run in `awaiting_plan_approval`, three runs in `awaiting_human` of which one waits for ship approval and one is driven, a finished and an unfinished run in `failed`, and a run in `building`
- **WHEN** the run list has loaded
- **THEN** the counts are 2 for Plan approval, 3 for Needs you and 2 for Failed

#### Scenario: Counts ignore the filter
- **GIVEN** a board with one run in each of `awaiting_plan_approval`, `awaiting_human` and `failed`
- **WHEN** the filter text matches none of them
- **THEN** each of the three columns shows a count of 0 and each of the three header counts is still 1

#### Scenario: Counts before and without the report
- **GIVEN** a run list with one run in `awaiting_human`, and a report request that is never answered
- **WHEN** the page has started but the run list has not loaded, and then the run list loads
- **THEN** the three counts are first `n/a`, and then Needs you shows 1 while the report is still unanswered

#### Scenario: Counts after a token change
- **GIVEN** a loaded board whose Needs you count is 1
- **WHEN** the token in the address changes and no run list has loaded with the new token
- **THEN** the three counts are `n/a`

### Requirement: Waiting work shortcuts
Each of the three counts SHALL be part of a button with the column's name, in the order Plan approval, Needs you and Failed. Activating one, by mouse, touch or keyboard, SHALL scroll the board to the column of that name and move focus to the column's heading, also when the count is 0. It SHALL NOT change the filter.

#### Scenario: Shortcut leads to its column
- **GIVEN** a loaded board without a filter
- **WHEN** each of the three shortcuts is activated in turn
- **THEN** each time the column of that name is scrolled into view and its heading has the focus

#### Scenario: Shortcut with a count of 0
- **GIVEN** a loaded board with no failed run
- **WHEN** the Failed shortcut is activated
- **THEN** the Failed column is scrolled into view, its heading has the focus, and the column shows no message about the filter

#### Scenario: Shortcuts work from the keyboard
- **WHEN** the dashboard page is requested with `GET /`
- **THEN** each shortcut is a `button` element with `type="button"`, and each of the three column headings can receive focus from the script without being a stop in the tab order

### Requirement: Chosen column hidden by the filter
When a shortcut is activated and the filter hides every run of its column, that column SHALL say below its heading how many runs are hidden, with a Clear filter button that clears the filter and focuses the heading. The message SHALL last until the filter text changes, another shortcut is activated, or the filter no longer hides every run of the column. The dashboard SHALL NOT clear the filter unless the person asks for it.

#### Scenario: Hidden column says so
- **GIVEN** two runs in `awaiting_human` and a filter that matches neither
- **WHEN** the Needs you shortcut is activated
- **THEN** the Needs you column shows `Runs hidden by the filter: 2.` and a Clear filter button, no other column shows such a message, its heading has the focus, and the filter text is unchanged

#### Scenario: Clearing from the column
- **GIVEN** the Needs you column shows the message about hidden runs
- **WHEN** its Clear filter button is activated
- **THEN** the filter is empty, the column shows its runs and no message, and its heading has the focus

#### Scenario: Message kept across a refresh
- **GIVEN** the Needs you column shows the message about hidden runs and its Clear filter button has the focus
- **WHEN** a periodic refresh brings the same runs
- **THEN** the message, the focus on its button and the filter text are unchanged

#### Scenario: Message goes away
- **GIVEN** the Needs you column shows the message about hidden runs
- **WHEN** the filter text changes to another text that hides the same runs, or the Failed shortcut is activated, or a refresh brings a run in that column which the filter matches
- **THEN** in each case the Needs you column no longer shows the message

#### Scenario: Chosen column still shows a run
- **GIVEN** two runs in `awaiting_human` and a filter that matches one of them
- **WHEN** the Needs you shortcut is activated
- **THEN** the column shows that run and no message, and the filter text is unchanged

### Requirement: Filter result
While a filter is set, the status line SHALL show how many runs are shown out of all runs. When the filter matches none of the runs, the status line SHALL also say so, and a Clear filter button SHALL be shown beside the filter, which clears it and moves focus to the filter input. Text of only spaces SHALL count as no filter.

#### Scenario: Shown out of all
- **GIVEN** a loaded board of three runs
- **WHEN** the filter matches one of them, and is then emptied
- **THEN** the status line shows `Showing 1 of 3 runs.` and then `3 runs shown.`, and the header's number of runs is 3 both times

#### Scenario: Empty result offers to clear
- **GIVEN** a loaded board of three runs
- **WHEN** the filter matches none of them, and the Clear filter button beside the filter is then activated
- **THEN** the status line first shows `No runs match the filter. Showing 0 of 3 runs.`, and afterwards the filter is empty, all three runs are shown, the filter input has the focus and the button is hidden

#### Scenario: No clear button without an empty result
- **WHEN** the filter is empty, or matches at least one run, or there are no runs at all
- **THEN** the Clear filter button beside the filter is hidden

### Requirement: Plan approval in the detail panel
The detail panel of a run in `awaiting_plan_approval` SHALL show, directly after the run id and state:
- when the run is not being driven, the card's note and `resume` command with its copy button
- when it is being driven, that the approval is answered in the terminal that runs it, and no command
- while that is not known, neither

It SHALL follow the driving status on each refresh, and SHALL offer no approval of a plan in the browser.

#### Scenario: Panel of a stopped plan
- **GIVEN** a run `run-2` in `awaiting_plan_approval` that is not being driven
- **WHEN** its detail panel is opened from its card, or by loading the page with `run=run-2` in the fragment
- **THEN** once the run list has loaded, the panel shows `Answer the plan approval in a terminal.` and `software-factory resume run-2` before the Request section, with a button that copies that command, and no Approve button

#### Scenario: Panel of a driven plan
- **GIVEN** a run in `awaiting_plan_approval` that is being driven
- **WHEN** its detail panel is opened
- **THEN** the panel shows `Answer the plan approval in the terminal that runs it.` before the Request section, and no `software-factory resume` command

#### Scenario: Plan becomes driven while the panel is open
- **GIVEN** an open detail panel that shows the `resume` command of a stopped plan
- **WHEN** a refresh finds that the run is being driven
- **THEN** the panel shows the text for a driven plan and no command

#### Scenario: Driving status not known
- **GIVEN** a run in `awaiting_plan_approval` whose panel is opened by the address
- **WHEN** the run's detail has loaded and the run list has not
- **THEN** the panel shows neither the `resume` command nor either text about where to answer

#### Scenario: No plan guidance in other states
- **GIVEN** a run in `building`
- **WHEN** its detail panel is opened
- **THEN** the panel shows no `resume` command and no text about a plan approval

### Requirement: Ship approval in the detail panel
The detail panel of a run that waits for ship approval, which is a run in `awaiting_human` whose resume state is `shipping`, SHALL say next to its decision commands that ship approval is decided with the terminal commands, whether or not the run is being driven. It SHALL NOT say so for any other run.

#### Scenario: Ship approval explained
- **GIVEN** a run `run-1` in `awaiting_human` with resume state `shipping`, once driven and once not
- **WHEN** its detail panel is opened
- **THEN** both times the panel shows `Ship approval is decided with these terminal commands.` with `software-factory approve run-1` and `software-factory reject run-1`, and no Approve or Reject button

#### Scenario: Other decisions
- **GIVEN** a run in `awaiting_human` with resume state `building`
- **WHEN** its detail panel is opened
- **THEN** the panel shows the decision commands and does not mention ship approval
