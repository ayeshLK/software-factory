# Spec Delta

## ADDED Requirements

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

## MODIFIED Requirements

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
`GET /api/runs` SHALL return a JSON array with one entry per run in the repository's run store, oldest first, each with the run id, state, reason when present, the state the run resumes to when present, request text, tasks done and total, calls used, pull request URL when present, created and updated times, the time it was finished when it is finished, whether the run waits for a person, and whether a live process is currently driving the run.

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

### Requirement: Dashboard-started processes end with the server
The server SHALL start background processes only for the approve endpoint, only through the platform module, and SHALL stop every process it started, with its process group, when it shuts down. A run whose process was stopped this way SHALL stay resumable with `software-factory resume <run>`. The finish endpoint SHALL start no background process.

#### Scenario: Shutdown stops children
- **GIVEN** the server started a background process for an approved run that is still running
- **WHEN** the server is stopped
- **THEN** that process is no longer running and the run's driver lock is no longer held by a live process
