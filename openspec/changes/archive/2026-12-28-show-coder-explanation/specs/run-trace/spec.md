## ADDED Requirements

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
