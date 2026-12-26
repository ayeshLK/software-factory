# Spec Delta

## MODIFIED Requirements

### Requirement: A budget-stopped run can be reopened
The factory SHALL provide a command that moves a failed run to awaiting human so a person can approve it and continue, only when the run was stopped by the call budget or the elapsed-time budget, as shown by the run's stop reason together with a matching stop event in its trace. It SHALL NOT reopen a run that failed for any other reason or that has a finish record, and SHALL say why.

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

#### Scenario: Finished run refused
- **GIVEN** a run that a budget stopped and a person then finished
- **WHEN** a person reopens it
- **THEN** the command is refused with a message that the run is finished, and the run is unchanged
