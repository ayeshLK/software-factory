## MODIFIED Requirements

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

## ADDED Requirements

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
