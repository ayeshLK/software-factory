## ADDED Requirements

### Requirement: A budget-stopped run can be reopened
The factory SHALL provide a command that moves a failed run to awaiting human so a person can approve it and continue, only when the run was stopped by the call budget or the elapsed-time budget, as shown by the run's stop reason together with a matching stop event in its trace. It SHALL NOT reopen a run that failed for any other reason, and SHALL say why.

#### Scenario: Time-budget stop reopened
- **WHEN** a person reopens a run that was stopped by the elapsed-time budget
- **THEN** the run is awaiting human with a reason that names the budget, and approving it continues the run

#### Scenario: Call-budget stop reopened
- **WHEN** a person reopens a run that was stopped by the call budget
- **THEN** the run is awaiting human and approving it continues the run

#### Scenario: Rejected run refused
- **WHEN** a person reopens a run that a person rejected
- **THEN** the command is refused, the run stays failed, and the reason says that only budget stops can be reopened

#### Scenario: Plan tampering refused
- **WHEN** a person reopens a run that was stopped because an agent changed the approved plan
- **THEN** the command is refused and the run stays failed

#### Scenario: Run that is not failed
- **WHEN** a person reopens a run that is not failed
- **THEN** the command is refused and the run is unchanged

### Requirement: Reopening renews the budgets
Reopening a run SHALL start a fresh allowance: calls and working time SHALL be counted from the moment of reopening against the configured budgets, and the time between the stop and the reopening SHALL NOT count as working time. The totals recorded for the run SHALL be unchanged.

#### Scenario: Fresh call allowance
- **WHEN** a run stopped by the call budget is reopened and continued
- **THEN** it may make the configured number of calls again before the call budget stops it

#### Scenario: Fresh time allowance
- **WHEN** a run stopped by the time budget is reopened and continued
- **THEN** it may work for the configured time again, and the days it sat failed do not count

#### Scenario: Totals preserved
- **WHEN** a run is reopened
- **THEN** its recorded call count and creation time are unchanged, so the report still shows the run's full cost

### Requirement: Reopening is traced
The factory SHALL record each reopening as a trace event that names the budget kind that stopped the run and carries no text.

#### Scenario: Reopen event
- **WHEN** a run is reopened
- **THEN** the trace has a run reopened event naming the budget kind
