# Spec Delta

## ADDED Requirements

### Requirement: A stop over read isolation keeps requests and notes apart
When a person answers `test` or `both` and the tester cannot be kept from the implementation, the run SHALL stop again without running the tester. It SHALL keep the reviewer's test requests, the person's note, the failing output and the judge's note apart from each other. The stop message SHALL show the requests and SHALL NOT show the note as one of them.

#### Scenario: Stopped again
- **GIVEN** a run that stopped with test requests from the reviewer
- **WHEN** the person answers `test` with a note and the harness cannot deny reads
- **THEN** no tester step runs, and the new stop message holds the text of the requests and not the text of the note

#### Scenario: Answered when reads can be denied
- **GIVEN** a run with test requests from the reviewer that stopped again over read isolation after an answer with a note
- **WHEN** the person answers `test` without a note and the harness can now deny reads
- **THEN** the tester works in its private copy, and its input holds the reviewer's requests and the earlier note

#### Scenario: Several stops in a row
- **GIVEN** a run with test requests from the reviewer that stopped over read isolation after an answer with a note, and again after an answer without one
- **WHEN** the person answers `both` and the harness can now deny reads
- **THEN** the tester's input holds the reviewer's requests and the note

#### Scenario: New note
- **GIVEN** a run with test requests from the reviewer that stopped again over read isolation after an answer with a note
- **WHEN** the person answers `test` with another note and the harness can now deny reads
- **THEN** the tester's input holds the reviewer's requests and the new note, and not the earlier one

### Requirement: A kept note reaches only the roles it was given to
After a stop over read isolation, the factory SHALL give the coder the person's kept note only when it came with an answer that named the coder. Otherwise a later answer that names the coder without a new note SHALL give it the failing output and the judge's note.

#### Scenario: Note given for the tests
- **GIVEN** a judged failure answered `test` with a note, and a new stop over read isolation
- **WHEN** the person answers `code` without a note
- **THEN** the coder's input holds the failing output and the judge's note, and not the person's note

#### Scenario: Note given for both
- **GIVEN** a judged failure answered `both` with a note, and a new stop over read isolation
- **WHEN** the person answers `code` without a note
- **THEN** the coder's input holds the failing output and the person's note

#### Scenario: Tests first and then both
- **GIVEN** a judged failure answered `test` with a note, and a new stop over read isolation
- **WHEN** the person answers `both` without a note and the harness can now deny reads
- **THEN** the tester's input holds the person's note and the coder's input does not
