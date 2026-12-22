## MODIFIED Requirements

### Requirement: Request restrictions
The server SHALL refuse with status 403 any request whose `Host` header is not `127.0.0.1:<port>` or `localhost:<port>` for its own port, and SHALL send no `Access-Control-Allow-Origin` header on any response. It SHALL accept POST only on `/api/runs/<run>/approve` and `/api/runs/<run>/reject`, SHALL refuse with status 405 any method other than POST on those two paths, and any method other than GET and HEAD on every other path.

#### Scenario: Foreign host header
- **WHEN** a client sends a request with the correct token and `Host: attacker.example:<port>`
- **THEN** the response status is 403 and the body contains no run data

#### Scenario: Mutating method
- **WHEN** a client sends `POST /api/runs/<run>` with the correct token
- **THEN** the response status is 405 and the run's `run.json` is unchanged

#### Scenario: Wrong method on a decision path
- **WHEN** a client sends `GET /api/runs/<run>/approve` or `DELETE /api/runs/<run>/reject` with the correct token
- **THEN** the response status is 405 and the run's `run.json` is unchanged

#### Scenario: No CORS
- **WHEN** a client sends an authorised `GET /api/runs` or `POST /api/runs/<run>/reject` with an `Origin` header
- **THEN** the response carries no `Access-Control-Allow-Origin` header

### Requirement: Run list API
`GET /api/runs` SHALL return a JSON array with one entry per run in the repository's run store, oldest first, each with the run id, state, reason when present, the state the run resumes to when present, request text, tasks done and total, calls used, pull request URL when present, created and updated times, whether the run waits for a person, and whether a live process is currently driving the run.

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

### Requirement: Metadata only
The control plane SHALL serve only run state, trace events, figures derived from them, and the name of the operating-system user running the server at `GET /api/whoami`. It SHALL NOT serve evidence files, plan files, diffs, worktree files, harness session content, log files of processes it started, configuration or environment values, and SHALL answer any other path under `/api/` with status 404.

#### Scenario: Evidence is not served
- **GIVEN** a run whose trace references an evidence file
- **WHEN** an authorised client requests `GET /api/runs/<run>/evidence/<file>`
- **THEN** the response status is 404 and the body does not contain the evidence file's content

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

## ADDED Requirements

### Requirement: Decision request checks
A POST to a decision path SHALL be refused, with no change, with status 403 when its `Origin` header is missing or is not `http://127.0.0.1:<port>` or `http://localhost:<port>`, with status 415 when its content type is not `application/json`, and with status 400 when its body is larger than 4096 bytes or is not a JSON object. The token check SHALL apply as for every API request.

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

### Requirement: Requests that read change nothing
GET and HEAD requests SHALL NOT change run state, the trace, the repository or any file. The dashboard script SHALL send every request through one helper that adds the bearer token, SHALL contain no `<form`, `XMLHttpRequest` or `WebSocket`, and its only non-GET requests SHALL be POSTs to the two decision paths.

#### Scenario: Serving changes nothing
- **GIVEN** a repository with runs
- **WHEN** an authorised client requests every GET endpoint for every run
- **THEN** every `run.json` and `events.jsonl` in the run store is byte-for-byte unchanged and no file was added to the run store

#### Scenario: Only decision POSTs from the dashboard
- **WHEN** the dashboard page and script are requested
- **THEN** they contain no `<form`, no `XMLHttpRequest` and no `WebSocket`, the only request method other than GET in the script is POST, and POST is used only with the `approve` and `reject` paths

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
The server SHALL start processes only for the approve endpoint, only through the platform module, and SHALL stop every process it started, with its process group, when it shuts down. A run whose process was stopped this way SHALL stay resumable with `software-factory resume <run>`.

#### Scenario: Shutdown stops children
- **GIVEN** the server started a background process for an approved run that is still running
- **WHEN** the server is stopped
- **THEN** that process is no longer running and the run's driver lock is no longer held by a live process

## REMOVED Requirements

### Requirement: Read-only control plane
**Reason**: The dashboard now resolves runs waiting for a person through the decision endpoints; that is the purpose of this change.
**Migration**: Read requests still change nothing (see "Requests that read change nothing"); decisions are specified by "Decision endpoints", "Decision refusals", "Decision request checks", "Decision buttons" and "Decision dialog". The CLI `approve` and `reject` commands keep working unchanged.
