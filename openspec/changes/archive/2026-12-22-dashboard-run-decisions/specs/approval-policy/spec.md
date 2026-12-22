## ADDED Requirements

### Requirement: Needs-you decisions recorded
Every approval or rejection of a run in `awaiting_human`, made with the `approve` or `reject` command or from the dashboard, SHALL be recorded in the run's trace as one event with the decision, the name of the person who made it, the channel (`cli` or `dashboard`) and the time. The CLI SHALL use the operating-system user's name. The event SHALL NOT contain the rejection reason. A decision that is refused SHALL record nothing.

#### Scenario: CLI approval recorded
- **GIVEN** a run in `awaiting_human` with resume state `building`
- **WHEN** a user runs `software-factory approve <run>` as operating-system user `ada`
- **THEN** the trace has one human-decision event with decision approved, name `ada` and channel `cli`, appended before any event of the continued run

#### Scenario: Dashboard rejection recorded
- **WHEN** a waiting run is rejected from the dashboard with name `Grace` and reason `secret detail`
- **THEN** the trace has one human-decision event with decision rejected, name `Grace` and channel `dashboard`, and the string `secret detail` does not appear in `events.jsonl`

#### Scenario: Refused decision not recorded
- **GIVEN** a run in `building`
- **WHEN** a user runs `software-factory reject <run>`
- **THEN** the command fails and no event is appended to the trace

### Requirement: Missing prompt is not a decision
When a process has no way to ask a person, the factory SHALL neither approve nor reject a plan or ship request on that person's behalf: it SHALL stop at the gate and leave the request open. This does not change that a closed or empty answer to a prompt that was shown is a rejection.

#### Scenario: No prompt at the plan gate
- **WHEN** a process started without a prompt reaches the plan gate
- **THEN** the plan is neither approved nor rejected and the run stays in `awaiting_plan_approval`

#### Scenario: Closed input still rejects
- **WHEN** a terminal prompt for the plan receives end of input before an answer
- **THEN** the request is rejected, as before
