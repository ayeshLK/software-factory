## ADDED Requirements

### Requirement: The probe reports whether parallel build is available
`run --probe` SHALL report whether a task that declares an interface can be built with its tests and code in parallel on this machine, and SHALL name what is missing when it cannot.

#### Scenario: Both harnesses can restrict reads
- **WHEN** the harnesses bound to the tester and the coder can both keep a step from reading a directory
- **THEN** the probe reports that parallel build is available

#### Scenario: A harness cannot restrict reads
- **WHEN** the harness bound to either role cannot restrict reads
- **THEN** the probe reports that tasks will be built in sequence, names the role and harness, and names what is missing

#### Scenario: Probe finds no other problem
- **WHEN** parallel build is unavailable but every binding works
- **THEN** the probe still succeeds
