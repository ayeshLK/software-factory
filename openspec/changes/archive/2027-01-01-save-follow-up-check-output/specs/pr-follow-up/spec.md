## MODIFIED Requirements

### Requirement: Every push is verified and its risk recorded
Before pushing, the factory SHALL re-run the final checks and compute risk from the round's own changes, including the files where it resolved conflicts, and record it in the trace. The factory SHALL NOT ask anyone before pushing to the open pull request; the person who merges it is the gate. Output of failed final checks SHALL be kept only in a new evidence file, never replacing another, that the gate event references and the stop reason names.

#### Scenario: Policy is auto
- **WHEN** the final checks pass for a round
- **THEN** the changes are pushed without asking

#### Scenario: Sensitive path touched
- **WHEN** a round changes a sensitive path
- **THEN** the changes are pushed without asking, and the round's risk is recorded as high in the trace

#### Scenario: Merged base changes do not raise risk
- **WHEN** the merged base brings in a sensitive file that had no conflict
- **THEN** that file does not raise the round's risk

#### Scenario: Final checks fail
- **WHEN** a pinned command fails in the final checks
- **THEN** nothing is pushed and the run awaits a person

#### Scenario: Output of failed checks is kept
- **GIVEN** a round with one pinned command that fails and one that passes in the final checks
- **WHEN** the run stops for a person
- **THEN** the round's `final-verification` gate event references `evidence/follow-up-final-verification-1.txt`, which holds the failing command, its name, its exit code and its output in the format the ship gate uses, and nothing from the passing command

#### Scenario: Stop reason names the output file
- **WHEN** the run stops because a pinned command failed in the final checks
- **THEN** the stop reason names the failing command and the evidence file that the gate event references

#### Scenario: Checks fail again in the same round
- **GIVEN** a run that stopped because its final checks failed
- **WHEN** a person approves it and the final checks fail again with different output
- **THEN** there are two evidence files, numbered 1 and 2, each holding the output of its own failure, and each gate event references its own file

#### Scenario: Checks fail in different rounds
- **GIVEN** a run with an evidence file from failed final checks in an earlier round
- **WHEN** the final checks of a later round fail with different output
- **THEN** the later file takes the next unused number, so there are two evidence files, each holding the output of its own failure, and each gate event references its own file

#### Scenario: Ship gate evidence is left alone
- **GIVEN** a run whose evidence holds `final-verification.txt` from the ship gate
- **WHEN** the final checks of a follow-up round fail
- **THEN** that file is unchanged and the round's output is in a file of its own

#### Scenario: Checks fail again after a commit is pushed during them
- **GIVEN** final checks that fail while someone pushes a commit to the pull request
- **WHEN** the factory brings the commit in and the checks fail again
- **THEN** each failure has its own evidence file, and the stop reason names the file of the last one

#### Scenario: Check output stays out of the trace
- **GIVEN** a pinned command that prints a distinctive string and fails in the final checks
- **WHEN** the run stops for a person
- **THEN** the string is in the evidence file and in neither `events.jsonl` nor `run.json`

#### Scenario: Exported check output is redacted
- **GIVEN** an evidence file from failed final checks that holds a string the redaction rules match
- **WHEN** the run is exported
- **THEN** the export includes the file with that string redacted

#### Scenario: Passing checks write no file
- **WHEN** every pinned command passes in the final checks, whether or not the traceability check passes
- **THEN** no evidence file for follow-up checks is written and the `final-verification` gate event has no evidence reference
