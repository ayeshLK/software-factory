# run-trace Specification

## Purpose

Defines the record the factory keeps of every run, content-light and linked to harness session logs, so runs can be explained, compared and used to improve the factory without leaking sensitive content.

## Requirements

### Requirement: Append-only event log
The factory SHALL append one event per significant step to a per-run log, and events SHALL NOT be modified after they are written.

#### Scenario: Step recorded
- **WHEN** an agent step or gate completes
- **THEN** an event is appended with run, task, attempt, role, harness, model and outcome

### Requirement: Events carry metadata, not content
Factory events SHALL contain identifiers, hashes, verdicts, counts, tokens, cost and duration, and SHALL reference rather than copy prompts, transcripts, source code and tool output.

#### Scenario: Gate failure recorded
- **WHEN** a test gate fails
- **THEN** the event records the failure flag and a reference to the evidence and does not embed the full output

### Requirement: Causal links
Each event SHALL identify the event that caused it, so a retry points at the gate failure that triggered it.

#### Scenario: Retry traced to failure
- **WHEN** an attempt is retried after a gate failure
- **THEN** the retry's event references the failing gate's event

### Requirement: Session references
Each agent step event SHALL include a reference to the harness session, including harness, session id and location, or an explicit null when the harness keeps no session.

#### Scenario: Session persistence disabled
- **WHEN** the harness does not persist sessions
- **THEN** the event records a null reference and run-level metrics remain available

### Requirement: Version attribution
Each event SHALL record the factory version, the harness CLI version and a hash of each prompt layer used.

#### Scenario: Prompt changed between runs
- **WHEN** two runs differ in a project prompt
- **THEN** their events carry different hashes for that prompt layer

### Requirement: Session existence check
At the end of a run the factory SHALL record whether each referenced session still exists.

#### Scenario: Session deleted
- **WHEN** a referenced session file was removed by the harness
- **THEN** the run record marks the reference as missing

### Requirement: Plan edits recorded
The factory SHALL store the approved plan by content and the difference between the planner's draft and the approved plan.

#### Scenario: Human changes a task
- **WHEN** a human edits a task at the plan gate
- **THEN** the difference is stored with the run

### Requirement: Redaction on export and archive
The factory SHALL redact secrets, environment values and configured patterns when exporting or archiving a run, and SHALL NOT require sensitive content to be stored in its own log.

#### Scenario: Export a run
- **WHEN** a user exports a run
- **THEN** referenced content is resolved and passed through redaction before it is written to the bundle

#### Scenario: Archive sessions opt-in
- **WHEN** the user archives a run without choosing to include sessions
- **THEN** no session content is copied

### Requirement: Local by default
The factory SHALL keep traces on the local machine and SHALL NOT transmit them elsewhere unless the user explicitly exports them.

#### Scenario: Normal run
- **WHEN** a run completes
- **THEN** no trace data has left the machine

### Requirement: Reports
The factory SHALL provide a report of a single run's timeline and aggregate reports across runs, including first-pass rate per role, retries per gate and cost per task.

#### Scenario: Aggregate report
- **WHEN** a user requests an aggregate report over several runs
- **THEN** the report shows first-pass rate per role, retries per gate and cost per task

### Requirement: Tolerant session readers
Reading harness session logs for analysis SHALL tolerate format differences and SHALL NOT affect run state or gate outcomes.

#### Scenario: Unreadable session format
- **WHEN** a session log cannot be parsed
- **THEN** analysis features report it as unreadable and the run's results are unchanged

### Requirement: Failing evidence kept beside the log
The factory SHALL store the output behind a failing gate in an evidence file under the run directory and reference it from the gate event.

#### Scenario: Verification fails
- **WHEN** the pinned commands fail
- **THEN** the gate event carries an evidence reference and the output is in that file, not in the event

### Requirement: Archives never overwrite and need a finished run
The factory SHALL archive only runs that have finished, SHALL NOT overwrite an existing archive, and SHALL leave the live run in place.

#### Scenario: Archive a running run
- **WHEN** a user archives a run that is still in progress
- **THEN** the archive is refused

### Requirement: No network use of its own
The factory SHALL make no outbound network calls itself. Only the harness programs and the git remote it starts as separate programs MAY use the network. The only network code the factory SHALL contain is the control plane's inbound listener on the loopback interface, kept in a single platform module.

#### Scenario: Source inspection
- **WHEN** the factory's source is checked
- **THEN** it calls no outbound network API (no `fetch`, `XMLHttpRequest`, `WebSocket`, `net`, `tls`, `dgram`, `dns`, `https` or `http2` module), and the `http` module is imported by the platform's control-plane listener module and by no other file

#### Scenario: No network dependencies
- **WHEN** the package's runtime dependencies are checked
- **THEN** they are exactly `zod`

#### Scenario: Normal run opens no listener
- **WHEN** the factory's source is checked for callers of the platform's listener
- **THEN** the listener is started only by the control plane, and the control plane is started only by the `serve` command, so `run`, `resume` and `approve` open no listener

### Requirement: Planning chat metadata
For a planning step that used the chat UI, the trace SHALL record the planning UI used, the number of turns, the session reference, and each turn's tokens, cost and duration where the harness reported them. It SHALL NOT record the text of user messages, agent replies or gate feedback.

#### Scenario: Chat recorded as metadata
- **WHEN** a planning chat of three turns finishes
- **THEN** the trace records the planning UI `chat`, a turn count of three, the session reference and per-turn token and cost figures

#### Scenario: No message content in the trace
- **WHEN** the user types a message containing a distinctive marker string during the planning chat
- **THEN** no event in the run's trace contains that marker string

### Requirement: Coder text kept out of the trace
The text kept from a coder's last step SHALL be stored only in its evidence file. The factory SHALL NOT copy it into a trace event, the stop reason or any other field of `run.json`; `run.json` SHALL hold only a reference to the file.

#### Scenario: Reply is not in the trace
- **GIVEN** a coder whose reply contains a distinctive marker
- **WHEN** the run stops for a person and shows the reply
- **THEN** the marker is in the evidence file and in neither `events.jsonl` nor `run.json`

#### Scenario: Error is not in the trace
- **GIVEN** a coder whose last step fails with an error that contains a distinctive marker
- **WHEN** the run stops for a person and shows the error
- **THEN** the marker is in neither `events.jsonl` nor `run.json`

### Requirement: Coder text cleaned before it is stored
Before the text of a coder's last step is written, the factory SHALL strip its terminal control sequences and characters, keeping tabs and newlines, and SHALL then apply the redaction used for exports: the built-in patterns, `trace.redactPatterns` and `trace.redactEnv`. Text SHALL be redacted before it is cut.

#### Scenario: Control characters stripped
- **GIVEN** a reply with colour codes, a cursor movement and a window title sequence around ordinary words on two lines
- **WHEN** the run stops for a person
- **THEN** the evidence file and the shown text hold the words on two lines and no escape character

#### Scenario: Secrets redacted
- **GIVEN** a configured redaction pattern, a variable named in `trace.redactEnv`, and a reply that holds a match for the pattern, the variable's value and a GitHub token
- **WHEN** the run stops for a person
- **THEN** the evidence file, the stop message and `status` hold `[REDACTED]` in place of all three

#### Scenario: Secret split by a control character
- **GIVEN** a reply that holds a GitHub token with a colour code inside it
- **WHEN** the run stops for a person
- **THEN** neither the token nor its parts are in the evidence file

#### Scenario: Secret across the cut
- **GIVEN** a reply in which a GitHub token starts before character 1,500 and ends after it
- **WHEN** the run stops for a person
- **THEN** no part of the token is shown
