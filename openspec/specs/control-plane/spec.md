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
The control plane SHALL NOT change run state, the trace, the repository or any file. Approving, rejecting, resuming and starting runs SHALL remain CLI commands, and the dashboard SHALL show, for each run waiting for a person, the `approve` and `reject` commands that resolve it.

#### Scenario: Serving changes nothing
- **GIVEN** a repository with runs
- **WHEN** an authorised client requests every API endpoint for every run
- **THEN** every `run.json` and `events.jsonl` in the run store is byte-for-byte unchanged and no file was added to the run store

#### Scenario: Dashboard points to the CLI for decisions
- **GIVEN** a run in `awaiting_human`
- **WHEN** the dashboard page is requested with `GET /`
- **THEN** the page contains the text `software-factory approve` and `software-factory reject` used to render the commands for waiting runs, and contains no form or button that sends a non-GET request

### Requirement: Self-contained dashboard
`GET /` SHALL return an HTML dashboard, with its script served by the same server at `GET /app.js`, that loads no script, style, font or image from any other origin and uses no inline script, reads the access token from the URL fragment, sends it as a bearer token to the API, and refreshes the run list periodically. The page SHALL send a `Content-Security-Policy` that restricts connections to the server's own origin.

#### Scenario: No external resources
- **WHEN** a client requests `GET /`
- **THEN** the response is `text/html`, carries a `Content-Security-Policy` header with `default-src 'self'` or stricter, and the body references no `http://` or `https://` URL

#### Scenario: Page carries no data
- **GIVEN** a repository with runs
- **WHEN** a client requests `GET /` without a token
- **THEN** the response status is 200 and the body contains no run id
